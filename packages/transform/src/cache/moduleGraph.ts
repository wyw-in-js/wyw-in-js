/**
 * The graph of modules and their freshness: the one owner of the freshness
 * state of a `TransformCacheCollection`. Each collection has its own graph.
 *
 * - A node is a request under the key salt of the cache: `(RequestId, salt)`,
 *   whose key is the `CacheKey` of its cached values.
 * - A node has facets: its entrypoint, its exports, its barrel manifest, the
 *   static facts computed for its file, and its prepared code. The values of
 *   the first three live in the public maps of the cache, which the graph
 *   reads from the cache; static facts live here. Prepared code still lives
 *   in the eval broker, which learns about changes through
 *   `consumeInvalidation`.
 * - A facet depends on files through edges: an `output` edge carries every
 *   change of the file and of what the file's own output depends on; an
 *   `invalidation` edge carries only the changes of that one file.
 * - A file on disk (`DiskPath`) has a generation: the clock of the graph at
 *   its last change. A facet is current while no file it depends on changed
 *   after the generation it was recorded at.
 * - A request has one fingerprint for every salt: the hashes of the bytes
 *   that each channel (`fs` on disk, `loaded` from a loader) delivered, the
 *   hash one channel is expected to deliver after the other one changed, the
 *   stat of the file and the loaded code.
 *
 * - The generation of an entrypoint lives on the entrypoint value itself,
 *   under a key of this graph (`entrypointGeneration.ts`).
 *
 * The graph answers `facet` (a facet, if it is current), `recordFacet`
 * (record a facet with its edges at a given generation) and `fileChanged` (a
 * file changed). It also detects changes: it observes the disk, checks the
 * sources of entrypoints and evicts stale entries (`moduleGraphChanges.ts`).
 * Every answer about freshness goes through one walk of the closure there.
 * The graph reads files only through the adapter of the cache, and evicts
 * entries and learns about unknown graphs through the cache, which keeps the
 * calls of the pipeline observer.
 */
import type { BarrelManifestCacheEntry } from '../transform/barrelManifest.types';

import {
  fromCacheKey,
  toCacheKey,
  toDiskPath,
  toRequestId,
  type CacheKey,
  type DiskPath,
  type RequestId,
} from './cacheKey';
import {
  isEntrypointGraphIncomplete,
  type EntrypointDependencySnapshot,
  type IBaseCachedEntrypoint,
} from './cacheTypes';
import { ContentHashes } from './contentHashes';
import { hashDiskContent } from './diskContent';
import { EntrypointGenerations } from './entrypointGeneration';
import { FileInvalidations } from './fileInvalidations';
import { FileScopedStore, type FileScopedStoreToken } from './fileScopedStore';
import type { CacheFileSystem } from './fileSystem';
import { readFileStat, type FileStat } from './fileStat';
import { joinEdges } from './joinEdges';
import type { LoadedSources } from './loadedSource';
import { ModuleGraphChanges, type SourceCheck } from './moduleGraphChanges';
import { hashContent } from '../utils/contentHash';

/** The public maps of a cache: the values of the facets of its nodes. */
export interface GraphFacets<TEntrypoint extends IBaseCachedEntrypoint> {
  readonly barrelManifests: Map<string, BarrelManifestCacheEntry>;
  readonly entrypoints: Map<string, TEntrypoint>;
  readonly exports: Map<string, string[]>;
}

/**
 * The fields of the cache that the graph works with. A subclass of the cache
 * may declare such a field again, so the graph reads each one when it uses
 * it, never once when it is created.
 */
export interface GraphCacheFields<TEntrypoint extends IBaseCachedEntrypoint> {
  /** The key of the cached values of the request `id` under the salt. */
  cacheKey(id: string): CacheKey;
  /** Whether a walk with `token` may pass the unknown graph of `id`. */
  canTraverseUnknownGraph(id: string, token?: object): boolean;
  /** Records that a check with `token` passed the file of `id`. */
  recordTraversal(id: string, token: object): void;
  facets(): GraphFacets<TEntrypoint>;
  fileSystem(): CacheFileSystem;
  /** The loaded code of each request, with the disk bytes it came from. */
  loadedSources(): LoadedSources;
  /** Evicts the value of the request `id` from a public map. */
  invalidateCache(kind: FacetKind, id: string): void;
  /** The keys of the entrypoints published under the current salt. */
  publishedEntrypoints(): Set<string>;
}

export type FacetKind = keyof GraphFacets<IBaseCachedEntrypoint>;

/** The facets whose edges the graph records; an entrypoint carries its own. */
export type RecordedFacetKind = Exclude<FacetKind, 'entrypoints'>;

export type EdgeKind = 'invalidation' | 'output';

export type FacetEdges = ReadonlyMap<RequestId, EdgeKind>;

export type FileChangeCause = 'content' | 'explicit';

export interface GraphNode {
  readonly id: RequestId;
  readonly salt: string | null;
}

type ContentSource = 'fs' | 'loaded';

interface FacetRecord {
  readonly edges: FacetEdges;
  readonly generation: number;
}

type FacetValue<
  TEntrypoint extends IBaseCachedEntrypoint,
  TKind extends FacetKind,
> = GraphFacets<TEntrypoint>[TKind] extends Map<string, infer V> ? V : never;

const facetKinds: readonly FacetKind[] = [
  'barrelManifests',
  'entrypoints',
  'exports',
];

const recordedFacetKinds: readonly RecordedFacetKind[] = [
  'barrelManifests',
  'exports',
];

/** The edges of an entrypoint: its imports, then what it only read. */
const getEntrypointEdges = (
  entrypoint: Pick<
    IBaseCachedEntrypoint,
    'dependencies' | 'invalidationDependencies'
  >
): FacetEdges => {
  const edges = new Map<RequestId, EdgeKind>();
  entrypoint.dependencies.forEach(({ resolved }) => {
    if (resolved) edges.set(toRequestId(resolved), 'output');
  });
  entrypoint.invalidationDependencies?.forEach(({ resolved }) => {
    const id = resolved ? toRequestId(resolved) : null;
    if (id && !edges.has(id)) edges.set(id, 'invalidation');
  });
  return edges;
};

export class ModuleGraph<
  TEntrypoint extends IBaseCachedEntrypoint = IBaseCachedEntrypoint,
> {
  private clock = 0;

  /** The generation of each file: the clock at its last change. */
  private readonly changedFiles = new Map<DiskPath, number>();

  /** The latest change of or below each node that was known at its eviction. */
  private readonly changedClosures = new Map<RequestId, number>();

  /** The entrypoint edges of each node that `invalidateForFile` evicted. */
  private readonly lostEdges = new Map<RequestId, FacetRecord>();

  private readonly contentHashes = new ContentHashes();

  private readonly entrypointGenerations = new EntrypointGenerations();

  private readonly facetRecords: Record<
    RecordedFacetKind,
    Map<CacheKey, FacetRecord>
  > = { barrelManifests: new Map(), exports: new Map() };

  private readonly fileStats = new Map<RequestId, FileStat>();

  private readonly invalidations = new FileInvalidations();

  /**
   * The edges of an evicted or replaced entrypoint, kept until its node
   * publishes a complete one again.
   */
  private readonly keptNodeEdges = new Map<
    CacheKey,
    EntrypointDependencySnapshot
  >();

  private readonly staticFacts = new Map<
    FileScopedStoreToken<unknown>,
    FileScopedStore<unknown>
  >();

  private readonly changes: ModuleGraphChanges<TEntrypoint>;

  public constructor(private readonly cache: GraphCacheFields<TEntrypoint>) {
    this.changes = new ModuleGraphChanges(this, cache);
  }

  /** The current clock: the generation a facet recorded now gets. */
  public generation(): number {
    return this.clock;
  }

  /** The generation of the entrypoint value `entrypoint` in this graph. */
  public entrypointGeneration(entrypoint: unknown): number | undefined {
    return this.entrypointGenerations.read(entrypoint);
  }

  /**
   * Gives the entrypoint value `entrypoint` the generation `generation` in
   * this graph, the clock by default, unless it already has one here.
   */
  public giveEntrypointGeneration(
    entrypoint: object,
    generation: number = this.clock
  ): void {
    this.entrypointGenerations.write(entrypoint, generation);
  }

  /**
   * The value of a facet of `node`, if neither the file of the node nor a file
   * that the facet depends on changed after the facet was recorded.
   */
  public facet<TKind extends FacetKind>(
    node: GraphNode,
    kind: TKind
  ): FacetValue<TEntrypoint, TKind> | undefined {
    const key = toCacheKey(node.id, node.salt);
    const value = this.cache.facets()[kind].get(key);
    const record =
      value === undefined ? undefined : this.getFacetRecord(key, kind);
    if (
      record === undefined ||
      this.changes.changedAfter(
        node.id,
        node.salt,
        record.edges,
        record.generation
      )
    ) {
      return undefined;
    }

    return value as FacetValue<TEntrypoint, TKind>;
  }

  /** Records the edges of a facet of the node `key` at `generation`. */
  public recordFacet(
    key: CacheKey,
    kind: RecordedFacetKind,
    edges: FacetEdges,
    generation: number
  ): void {
    this.facetRecords[kind].set(key, { edges: new Map(edges), generation });
  }

  /** The generation that the facet `kind` of `key` was recorded at. */
  public facetGeneration(
    key: CacheKey,
    kind: RecordedFacetKind
  ): number | undefined {
    return this.facetRecords[kind].get(key)?.generation;
  }

  /** The files the recorded facets of `key` depend on. */
  public facetDependencies(key: CacheKey): Set<RequestId> {
    const dependencies = new Set<RequestId>();
    recordedFacetKinds.forEach((kind) => {
      this.facetRecords[kind].get(key)?.edges.forEach((_edge, id) => {
        dependencies.add(id);
      });
    });
    return dependencies;
  }

  /** Forgets the recorded facets of one kind, of every kind, or of one key. */
  public forgetFacets(kind?: FacetKind, key?: CacheKey): void {
    const kinds = kind === undefined ? recordedFacetKinds : [kind];
    kinds.forEach((name) => {
      if (name === 'entrypoints') return;
      if (key === undefined) this.facetRecords[name].clear();
      else this.facetRecords[name].delete(key);
    });
  }

  /**
   * A file changed. Its `content` changed: the file gets a new generation,
   * which is returned. It was invalidated `explicit`ly: the graph marks it
   * without a new generation, forgets its static facts and returns the nodes
   * of the file that have facets under `salt`.
   */
  public fileChanged(path: DiskPath, cause: 'content'): number;

  public fileChanged(
    path: DiskPath,
    cause: 'explicit',
    salt: string | null
  ): RequestId[];

  public fileChanged(
    path: DiskPath,
    cause: FileChangeCause,
    salt: string | null = null
  ): number | RequestId[] {
    if (cause === 'content') {
      this.clock += 1;
      this.changedFiles.set(path, this.clock);
      return this.clock;
    }

    this.invalidations.markExplicit(toRequestId(path));
    this.staticFacts.forEach((store) => store.forgetFile(path));
    return this.getNodesOfFile(path, salt);
  }

  /** The generation of `path`, if it changed since the last reset. */
  public changedAt(path: DiskPath): number | undefined {
    return this.changedFiles.get(path);
  }

  /** The node `id` loses its entries; readers must know of `generation`. */
  public recordClosureChange(id: RequestId, generation: number): void {
    this.changedClosures.set(
      id,
      Math.max(generation, this.changedClosures.get(id) ?? 0)
    );
  }

  /**
   * The latest change that readers of the node `key` of `id` have to know of:
   * of its own file, or below it when it lost its entries. What is published
   * for `id` later may read fewer files, so its edges no longer lead older
   * readers to the change. An invalidation changed nothing: it counts while the
   * node lacks an edge that it had before.
   */
  public changedForReaders(id: RequestId, key: CacheKey): number {
    const lost = this.lostEdges.get(id);
    const edges = lost && this.edgesOf(key);
    const lacksEdge =
      lost !== undefined &&
      [...lost.edges].some(([dependency, kind]) => {
        const current = edges?.get(dependency);
        return current !== 'output' && current !== kind;
      });
    return Math.max(
      this.changedAt(toDiskPath(id)) ?? 0,
      this.changedClosures.get(id) ?? 0,
      lacksEdge ? lost.generation : 0
    );
  }

  /** Whether `invalidateForFile` was called for the file of `id`. */
  public isExplicit(id: RequestId): boolean {
    return this.invalidations.isExplicit(id);
  }

  /** A new invalidation for every reader of the file of `id`. */
  public markInvalidated(id: RequestId): void {
    this.invalidations.mark(id);
  }

  /** Whether `id` has an invalidation it has not consumed yet. */
  public consumeInvalidation(id: RequestId): boolean {
    return this.invalidations.consume(id);
  }

  /** The static facts that `token` names, kept per file. */
  public staticFactsOf<TValue>(
    token: FileScopedStoreToken<TValue>
  ): FileScopedStore<TValue> {
    let store = this.staticFacts.get(token);
    if (!store) {
      store = new FileScopedStore();
      this.staticFacts.set(token, store);
    }

    return store as FileScopedStore<TValue>;
  }

  public nodeEdges(key: CacheKey): EntrypointDependencySnapshot | undefined {
    return this.keptNodeEdges.get(key);
  }

  public recordNodeEdges(
    key: CacheKey,
    snapshot: EntrypointDependencySnapshot
  ): void {
    this.keptNodeEdges.set(key, snapshot);
  }

  public forgetNodeEdges(key: CacheKey): void {
    this.keptNodeEdges.delete(key);
  }

  /**
   * Records a publication of `entrypoint` under the node `key`. A value
   * without a generation, one created outside the pipeline, gets the clock.
   */
  public recordPublication(key: CacheKey, entrypoint: unknown): void {
    this.cache.publishedEntrypoints().add(key);
    if (entrypoint && typeof entrypoint === 'object') {
      this.giveEntrypointGeneration(entrypoint);
    }
  }

  /**
   * Checks the source `content` that `source` delivered for `id` and the
   * closure of its node, evicts what is stale, and returns whether the node
   * changed or its graph is unknown.
   */
  public checkSource(
    id: RequestId,
    content: string,
    source: ContentSource,
    check: SourceCheck
  ): boolean {
    return this.changes.checkSource(id, content, source, check);
  }

  /** Whether the file of `id`, read at `diskPath`, changed on disk. */
  public checkFile(id: RequestId, diskPath?: DiskPath): boolean {
    return this.changes.checkFile(id, diskPath);
  }

  /** Observes the closure of the node of `id` and evicts what is stale. */
  public observeNode(id: RequestId): void {
    this.changes.observeNode(id);
  }

  /** The source of `id` on disk, read through the adapter of the cache. */
  public readSource(id: RequestId): string | undefined {
    try {
      return this.cache.fileSystem().readFile(toDiskPath(id));
    } catch {
      return undefined;
    }
  }

  /**
   * Evicts the entries of every request of the file of `id` under `salt`, and
   * marks an invalidation for `id`. The file gets no new generation.
   */
  public invalidateFile(id: RequestId, salt: string | null): void {
    const requests = this.fileChanged(toDiskPath(id), 'explicit', salt);
    requests.forEach((request) => {
      const key = toCacheKey(request, salt);
      // Only these survive the eviction: any other would count as lost at once.
      const edges = this.entrypointEdgesOf(key);
      if (!edges?.size) return;
      // An earlier loss that still counts keeps its generation.
      this.recordClosureChange(request, this.changedForReaders(request, key));
      this.clock += 1;
      this.lostEdges.set(request, { edges, generation: this.clock });
    });
    new Set([id, ...requests]).forEach((request) => {
      this.changes.evictEntries(request);
    });
    this.markInvalidated(id);
  }

  public contentHash(
    id: RequestId
  ): { fs?: string; loaded?: string } | undefined {
    return this.contentHashes.get(id);
  }

  public pendingSynchronization(
    id: RequestId
  ): { hash: string; source: ContentSource } | undefined {
    return this.contentHashes.getPendingSynchronization(id);
  }

  /** After a change of one channel, the other one may deliver `nextHash`. */
  public expectSynchronization(
    id: RequestId,
    source: ContentSource,
    previousHash: string | undefined,
    nextHash: string
  ): void {
    this.contentHashes.expectSynchronization(
      id,
      source,
      previousHash,
      nextHash
    );
  }

  public deletePendingSynchronization(id: RequestId): void {
    this.contentHashes.deletePendingSynchronization(id);
  }

  public clearPendingSynchronizations(): void {
    this.contentHashes.clearPendingSynchronizations();
  }

  /**
   * Records the hash of the bytes that `source` delivered for `id`. A new
   * loaded revision also records the disk bytes it came from as the `fs` hash
   * and its code; a disk revision records the stat of the file.
   */
  public recordContentHash(
    id: RequestId,
    source: ContentSource,
    hash: string,
    isPublication = false,
    loadedCode?: string
  ): void {
    const captureDiskBaseline = this.contentHashes.set(
      id,
      source,
      hash,
      isPublication
    );

    // Virtual/missing sources have no raw baseline. A later unmatched fs
    // revision stays conservative; never infer equivalence from mtime.
    const diskHash = captureDiskBaseline
      ? hashDiskContent(this.cache.fileSystem(), id)
      : undefined;
    if (diskHash !== undefined) {
      this.contentHashes.get(id)!.fs = diskHash;
      // This is a baseline, not a freshness probe. The first probe must
      // still read bytes even if the timestamp did not move.
      this.fileStats.delete(id);
    }

    if (source === 'loaded' && loadedCode !== undefined) {
      this.cache
        .loadedSources()
        .record(id, loadedCode, this.contentHashes.get(id)?.fs);
    }

    if (source === 'fs') {
      try {
        this.fileStats.set(
          id,
          readFileStat(this.cache.fileSystem(), toDiskPath(id))
        );
      } catch {
        // ignore
      }
    }
  }

  /**
   * Makes sure the graph knows the disk bytes of `id` when a value derived from
   * them is published. `textHash` is the hash of the text the value was built
   * from, if the value has one. A publication keeps the fingerprint the graph
   * already has, unless it brings a text of its own that differs from it: the
   * file may have changed since it was read, and only a check of the file may
   * accept other bytes, because it also gives the file a new generation. The
   * value comes from the disk, so later disk bytes are news even if a loader
   * delivered them first.
   */
  public recordDiskBaseline(id: RequestId, textHash?: string): void {
    const knownHash = this.contentHashes.get(id)?.fs;
    if (
      knownHash !== undefined &&
      (textHash === undefined || textHash === knownHash)
    ) {
      if (this.contentHashes.getPendingSynchronization(id)?.source === 'fs') {
        this.contentHashes.deletePendingSynchronization(id);
      }
      return;
    }

    const hash =
      textHash ??
      hashDiskContent(this.cache.fileSystem(), id) ??
      hashContent('');
    this.recordContentHash(id, 'fs', hash, true);
  }

  /** Forgets the hashes and the loaded code of `id`. */
  public forgetFingerprint(id: RequestId): void {
    this.contentHashes.delete(id);
    this.cache.loadedSources().delete(id);
  }

  public fileStat(id: RequestId): FileStat | undefined {
    return this.fileStats.get(id);
  }

  public recordFileStat(id: RequestId, stat: FileStat): void {
    this.fileStats.set(id, stat);
  }

  /**
   * A new key salt: the facets and edges of the old one are gone, generations
   * and fingerprints stay.
   */
  public resetForKeySalt(): void {
    this.forgetEntrypoints();
    this.forgetFacets();
  }

  /** The entrypoints were cleared: forget what was recorded for them. */
  public forgetEntrypoints(): void {
    this.cache.loadedSources().clear();
    this.cache.publishedEntrypoints().clear();
    this.keptNodeEdges.clear();
    this.contentHashes.clearPendingSynchronizations();
  }

  /** Recovery: forget fingerprints, generations and invalidations. */
  public resetForRecovery(): void {
    this.cache.loadedSources().clear();
    this.contentHashes.clear();
    this.fileStats.clear();
    this.invalidations.clear();
    this.changedFiles.clear();
    this.changedClosures.clear();
    this.lostEdges.clear();
  }

  /** The keys of the facets moved under a key salt. */
  public migrateKeys(remap: (key: string) => string): void {
    const migrate = <TValue>(map: Map<CacheKey, TValue>) => {
      const entries = Array.from(map.entries());
      map.clear();
      entries.forEach(([key, value]) => {
        map.set(remap(key) as CacheKey, value);
      });
    };

    migrate(this.facetRecords.barrelManifests);
    migrate(this.keptNodeEdges);
    migrate(this.facetRecords.exports);
    const publishedEntrypoints = this.cache.publishedEntrypoints();
    const published = [...publishedEntrypoints];
    publishedEntrypoints.clear();
    published.forEach((key) => publishedEntrypoints.add(remap(key)));
  }

  /**
   * The edges of the node `key`: those of its entrypoint and of its recorded
   * facets. A file that one of them reads as an output edge is an output edge.
   */
  public edgesOf(key: CacheKey): Map<RequestId, EdgeKind> {
    return joinEdges(
      this.entrypointEdgesOf(key),
      ...recordedFacetKinds.map((kind) =>
        this.cache.facets()[kind].has(key)
          ? this.facetRecords[kind].get(key)?.edges
          : undefined
      )
    );
  }

  /** The edges of the facet `kind` of the node `key`. */
  public facetEdges(key: CacheKey, kind: FacetKind): FacetEdges | undefined {
    return kind === 'entrypoints'
      ? this.entrypointEdgesOf(key)
      : this.facetRecords[kind].get(key)?.edges;
  }

  /**
   * The edges of the entrypoint of `key`: those of its publication, joined
   * with the kept edges while that publication is unfinished, or the kept
   * edges alone when it is gone.
   */
  private entrypointEdgesOf(key: CacheKey): FacetEdges | undefined {
    const entrypoint = this.cache.facets().entrypoints.get(key);
    const kept = this.keptNodeEdges.get(key);
    if (!kept) return entrypoint && getEntrypointEdges(entrypoint);
    if (!entrypoint) return getEntrypointEdges(kept);
    if (!isEntrypointGraphIncomplete(entrypoint)) {
      return getEntrypointEdges(entrypoint);
    }
    return joinEdges(getEntrypointEdges(kept), getEntrypointEdges(entrypoint));
  }

  private getFacetRecord(
    key: CacheKey,
    kind: FacetKind
  ): FacetRecord | undefined {
    if (kind !== 'entrypoints') return this.facetRecords[kind].get(key);
    const entrypoint = this.cache.facets().entrypoints.get(key);
    const generation = this.entrypointGeneration(entrypoint);
    const edges = this.facetEdges(key, kind);
    return generation === undefined || edges === undefined
      ? undefined
      : { edges, generation };
  }

  private getNodesOfFile(path: DiskPath, salt: string | null): RequestId[] {
    const nodes = new Set<RequestId>();
    facetKinds.forEach((kind) => {
      this.cache.facets()[kind].forEach((_value, key) => {
        const id = fromCacheKey(key, salt);
        if (id !== undefined && toDiskPath(id) === path) nodes.add(id);
      });
    });
    return [...nodes];
  }
}
