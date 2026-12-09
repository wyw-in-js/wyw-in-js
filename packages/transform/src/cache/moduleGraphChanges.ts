/**
 * How the module graph learns that something changed, and the one walk of
 * the closure of a node through which it answers every question about
 * freshness.
 *
 * Three rules decide it:
 *
 * 1. A file gets a new generation only when its own bytes change or it is
 *    gone. A node whose output is stale because a file it depends on changed
 *    loses its entries and gets an invalidation for its readers, without a new
 *    generation of its file.
 * 2. A node is current while no file of its closure changed after the
 *    generation of the node. A walk for one node compares the whole closure
 *    with that node's generation; every node it passes is compared with its
 *    own generation and evicted when it is stale.
 * 3. A new revision of the loader output of a file is no news for its
 *    importers while the disk still has the bytes they read: it only evicts
 *    the entries of the file. That holds for the first loader revision of a
 *    file that never changed, and for a revision that only follows a disk
 *    edit the graph already recorded. Other loader output over the same disk
 *    bytes gives the file a new generation.
 *
 * The walk observes the disk through the adapter of the cache: the stat of a
 * file, and its bytes only when the stat moved.
 */
import { logger } from '@wyw-in-js/shared';

import { hashContent } from '../utils/contentHash';

import {
  toCacheKey,
  toDiskPath,
  toRequestId,
  type CacheKey,
  type RequestId,
} from './cacheKey';
import {
  getEffectiveInvalidationDependencies,
  isEntrypointGraphIncomplete,
  isMissingFileError,
  type IBaseCachedEntrypoint,
} from './cacheTypes';
import { hashDiskContent } from './diskContent';
import { readEntrypointGeneration } from './entrypointGeneration';
import { isFileStatUnchanged, readFileStat, type FileStat } from './fileStat';
import type {
  EdgeKind,
  FacetEdges,
  GraphCacheFields,
  ModuleGraph,
} from './moduleGraph';

const cacheLogger = logger.extend('cache');

type ContentSource = 'fs' | 'loaded';

/** What one walk found about a node: the latest change in its closure. */
interface Visit {
  readonly latest: number;
  /** The graph below the node is unknown, and the walk may not pass it. */
  readonly unknown: boolean;
  /** The node itself, when its own graph is unknown. */
  readonly unknownNode?: RequestId;
  /**
   * The unknown graphs found below the node. A consumer that the node makes
   * stale drops them: it is not reused, whatever the graph below is.
   */
  readonly unknownBelow: ReadonlySet<RequestId>;
}

/** One walk of the closure of a node. */
interface Walk {
  readonly keyOf: (id: RequestId) => CacheKey;
  readonly memo: Map<string, Visit>;
  /** Observe the disk, find unknown graphs and evict stale nodes. */
  readonly observe: boolean;
  readonly token?: object;
  readonly visited: Set<RequestId>;
}

interface VisitOptions {
  /** Read the bytes of the file even if its stat has no fingerprint. */
  readonly force: boolean;
  readonly kind: EdgeKind;
}

const noGraphs: ReadonlySet<RequestId> = new Set();

/** How a source should be checked against the graph. */
export interface SourceCheck {
  readonly force?: boolean;
  /** The hash of the source, if the caller already computed it. */
  readonly knownHash?: string;
  readonly token?: object;
  readonly unknownDependencyGraphs: Set<string>;
  readonly visited?: ReadonlySet<string>;
}

const max = (left: number, right: number) => (left > right ? left : right);

/**
 * Adds the unknown graphs that `visit` found to `graphs`, for a consumer of
 * the generation `generation`: those below the node only while the node does
 * not make the consumer stale.
 */
const collectUnknownGraphs = (
  visit: Visit,
  generation: number,
  graphs: Set<string>
): void => {
  if (visit.unknownNode !== undefined) graphs.add(visit.unknownNode);
  if (visit.latest <= generation) {
    visit.unknownBelow.forEach((graph) => graphs.add(graph));
  }
};

export class ModuleGraphChanges<TEntrypoint extends IBaseCachedEntrypoint> {
  public constructor(
    private readonly graph: ModuleGraph<TEntrypoint>,
    private readonly cache: GraphCacheFields<TEntrypoint>
  ) {}

  /**
   * Checks the source `content` that `source` delivered for `id`, and the
   * closure of its node. Evicts what is stale and returns whether the node
   * changed or its graph is unknown.
   */
  public checkSource(
    id: RequestId,
    content: string,
    source: ContentSource,
    check: SourceCheck
  ): boolean {
    const walk = this.createWalk(true, check);
    const entrypoint = this.entrypoint(id);
    const key = walk.keyOf(id);
    const generation = this.nodeGeneration(key, entrypoint);
    let dependencyChanged = false;
    let graphIsUnknown = false;
    if (!walk.visited.has(id)) {
      walk.visited.add(id);
      const forced = getEffectiveInvalidationDependencies(
        entrypoint,
        this.graph.nodeEdges(key)
      );
      const path = new Set([id]);
      for (const [dependency, kind] of this.graph.edgesOf(key)) {
        const isForced = forced?.has(dependency) ?? false;
        const visit = this.visit(walk, dependency, path, {
          force: check.force === true || isForced,
          kind,
        });
        collectUnknownGraphs(visit, generation, check.unknownDependencyGraphs);
        if (visit.latest > generation && isForced) {
          cacheLogger(
            'dependency affecting output has changed, invalidate all for %s',
            id
          );
          this.evictFile(id);
          return true;
        }
        if (visit.latest > generation) dependencyChanged = true;
        else if (visit.unknown) graphIsUnknown = true;
      }
    }

    const { contentChanged } = this.acceptRevision(
      id,
      content,
      source,
      check.knownHash,
      dependencyChanged
    );
    if (contentChanged || dependencyChanged) return true;
    return graphIsUnknown;
  }

  /**
   * Whether the file of `id` changed on disk since the graph saw it. The file
   * is read at `diskPath`.
   */
  public checkFile(id: RequestId, diskPath = toDiskPath(id)): boolean {
    try {
      const currentStat = readFileStat(this.cache.fileSystem(), diskPath);
      if (isFileStatUnchanged(currentStat, this.graph.fileStat(id))) {
        return false;
      }

      const content = this.cache.fileSystem().readFile(diskPath);
      this.graph.recordFileStat(id, currentStat);
      return this.checkSource(id, content, 'fs', {
        unknownDependencyGraphs: new Set(),
      });
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.recordMissingFile(id);
      return true;
    }
  }

  /**
   * Observes the file of `id` and its closure, and evicts the nodes that are
   * stale. Unknown graphs are no evidence of a change and are not reported.
   */
  public observeNode(id: RequestId): void {
    const walk = this.createWalk(true, { unknownDependencyGraphs: new Set() });
    this.visit(walk, id, new Set(), { force: false, kind: 'output' });
  }

  /**
   * Whether a file that a facet recorded at `generation` depends on changed
   * after it: the file of the node, the files of `edges`, and the closure of
   * every output edge. Reads nothing and changes nothing.
   */
  public changedAfter(
    id: RequestId,
    salt: string | null,
    edges: FacetEdges,
    generation: number
  ): boolean {
    const walk: Walk = {
      keyOf: (request) => toCacheKey(request, salt),
      memo: new Map(),
      observe: false,
      visited: new Set([id]),
    };
    let latest = this.graph.changedAt(toDiskPath(id)) ?? 0;
    for (const [dependency, kind] of edges) {
      latest = max(
        latest,
        this.visit(walk, dependency, walk.visited, { force: false, kind })
          .latest
      );
    }
    return latest > generation;
  }

  /**
   * The file of `id` changed or is gone: its entries go, its readers get an
   * invalidation and the file gets a new generation.
   */
  public recordFileChange(id: RequestId): void {
    this.evictFile(id);
    this.graph.fileChanged(toDiskPath(id), 'content');
  }

  /** Evicts the entries of the request `id` and marks an invalidation. */
  public evictFile(id: RequestId): void {
    this.evictEntries(id);
    this.graph.markInvalidated(id);
  }

  /** Evicts the entries of the request `id` from the public maps. */
  public evictEntries(id: RequestId): void {
    this.graph.deletePendingSynchronization(id);
    (['barrelManifests', 'entrypoints', 'exports'] as const).forEach(
      (cacheName) => {
        this.cache.invalidateCache(cacheName, id);
      }
    );
  }

  private createWalk(observe: boolean, check: SourceCheck): Walk {
    return {
      keyOf: (id) => this.cache.cacheKey(id),
      memo: new Map(),
      observe,
      token: check.token,
      visited: new Set(
        [...(check.visited ?? [])].map((request) => toRequestId(request))
      ),
    };
  }

  private entrypoint(id: RequestId): TEntrypoint | undefined {
    return this.cache.facets().entrypoints.get(this.cache.cacheKey(id));
  }

  /**
   * The generation of the node `key`: the oldest of its entries, or of the
   * edges kept after its entrypoint went, or the clock for a node with none.
   */
  private nodeGeneration(key: CacheKey, entrypoint?: TEntrypoint): number {
    const generations = [
      entrypoint
        ? readEntrypointGeneration(entrypoint) ?? 0
        : this.graph.nodeEdges(key)?.invalidationVersion,
      ...(['barrelManifests', 'exports'] as const).map((kind) =>
        this.cache.facets()[kind].has(key)
          ? this.graph.facetGeneration(key, kind)
          : undefined
      ),
    ].filter((generation): generation is number => generation !== undefined);
    return generations.length > 0
      ? Math.min(...generations)
      : this.graph.generation();
  }

  private hasEntries(key: CacheKey): boolean {
    const facets = this.cache.facets();
    return (
      facets.entrypoints.has(key) ||
      facets.exports.has(key) ||
      facets.barrelManifests.has(key)
    );
  }

  /** Visits the file `id` that an edge of the kind `options.kind` leads to. */
  private visit(
    walk: Walk,
    id: RequestId,
    path: Set<RequestId>,
    options: VisitOptions
  ): Visit {
    const ownChange = this.graph.changedAt(toDiskPath(id)) ?? 0;
    if (!walk.observe) {
      // A facet carries over an invalidation edge the changes of that file.
      if (options.kind === 'invalidation' || walk.visited.has(id)) {
        return { latest: ownChange, unknown: false, unknownBelow: noGraphs };
      }
      walk.visited.add(id);
      let latest = ownChange;
      for (const [dependency, kind] of this.graph.edgesOf(walk.keyOf(id))) {
        latest = max(
          latest,
          this.visit(walk, dependency, path, { ...options, kind }).latest
        );
      }
      return { latest, unknown: false, unknownBelow: noGraphs };
    }

    const readOnly = options.kind === 'invalidation';
    const memoKey = `${options.force ? 'forced' : 'normal'}\0${
      readOnly ? 'read' : 'graph'
    }\0${id}`;
    const memoized = walk.memo.get(memoKey);
    if (memoized !== undefined) return memoized;
    if (path.has(id) || walk.visited.has(id)) {
      return { latest: ownChange, unknown: false, unknownBelow: noGraphs };
    }

    const visit = this.observeDependency(walk, id, path, options, readOnly);
    walk.memo.set(memoKey, visit);
    return visit;
  }

  private observeDependency(
    walk: Walk,
    id: RequestId,
    path: Set<RequestId>,
    options: VisitOptions,
    readOnly: boolean
  ): Visit {
    const key = walk.keyOf(id);
    const entrypoint = this.entrypoint(id);
    const keptEdges = this.graph.nodeEdges(key);
    const hasKeptEdges = keptEdges !== undefined;
    // A read-only consumer depends on the bytes it actually read, not on
    // an analysis/in-flight module's unfinished imports. Executable edges and
    // evicted previously-published modules still need a complete graph.
    const isReadOnlyLeaf =
      readOnly &&
      (entrypoint
        ? entrypoint.isProcessing === true ||
          (entrypoint.processingStarted === false && !hasKeptEdges)
        : !this.cache.publishedEntrypoints().has(key));
    const hasKnownGraph =
      isReadOnlyLeaf ||
      (entrypoint
        ? !isEntrypointGraphIncomplete(entrypoint) || hasKeptEdges
        : hasKeptEdges);
    const allowUnknownGraph = this.cache.canTraverseUnknownGraph(
      id,
      walk.token
    );
    const unknownNode = !hasKnownGraph && !allowUnknownGraph ? id : undefined;
    const observation = this.observeFile(
      id,
      options.force || entrypoint === undefined
    );
    if (observation === 'missing') {
      return {
        latest: this.graph.changedAt(toDiskPath(id)) ?? 0,
        unknown: false,
        unknownNode,
        unknownBelow: noGraphs,
      };
    }

    const unknownBelow = new Set<RequestId>();
    const graphIsUnknown =
      !hasKnownGraph ||
      (observation === 'stat' && this.graph.contentHash(id)?.fs === undefined);
    if (observation === 'stat' && graphIsUnknown && !allowUnknownGraph) {
      unknownBelow.add(id);
    }

    const generation = this.nodeGeneration(key, entrypoint);
    const forced = getEffectiveInvalidationDependencies(entrypoint, keptEdges);
    let latest = this.graph.changedAt(toDiskPath(id)) ?? 0;
    let nestedGraphIsUnknown = false;
    if (!(isReadOnlyLeaf && entrypoint)) {
      const nextPath = new Set(path).add(id);
      for (const [dependency, kind] of this.graph.edgesOf(key)) {
        const visit = this.visit(walk, dependency, nextPath, {
          force: options.force || (forced?.has(dependency) ?? false),
          kind,
        });
        collectUnknownGraphs(visit, generation, unknownBelow);
        latest = max(latest, visit.latest);
        if (visit.unknown && visit.latest <= generation) {
          nestedGraphIsUnknown = true;
        }
      }
    }

    if (latest > generation && this.hasEntries(key)) {
      cacheLogger('dependency of %s has changed, evict its entries', id);
      this.evictFile(id);
    }

    if (observation === 'stat' && graphIsUnknown) {
      if (!allowUnknownGraph) {
        cacheLogger(
          'dependency graph for %s is unknown, conservatively report as changed',
          id
        );
      }
      return {
        latest,
        unknown: !allowUnknownGraph,
        unknownNode,
        unknownBelow,
      };
    }
    return {
      latest,
      unknown: nestedGraphIsUnknown || unknownNode !== undefined,
      unknownNode,
      unknownBelow,
    };
  }

  /**
   * Observes the file of `id` on disk: its stat, and its bytes when the stat
   * moved, was never recorded, or has no fingerprint and `readUnfingerprinted`
   * asks for them. A change of the bytes gives the file a new generation.
   */
  private observeFile(
    id: RequestId,
    readUnfingerprinted: boolean
  ): 'missing' | 'read' | 'stat' {
    const diskPath = toDiskPath(id);
    const cachedStat = this.graph.fileStat(id);
    if (cachedStat !== undefined) {
      let currentStat: FileStat;
      try {
        currentStat = readFileStat(this.cache.fileSystem(), diskPath);
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
        this.recordMissingFile(id);
        return 'missing';
      }

      if (isFileStatUnchanged(currentStat, cachedStat)) {
        if (readUnfingerprinted && cachedStat.fingerprint === null) {
          return this.observeContentHash(id);
        }
        return 'stat';
      }
    }

    let content: string;
    try {
      content = this.cache.fileSystem().readFile(diskPath);
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.recordMissingFile(id);
      return 'missing';
    }

    this.acceptRevision(id, content, 'fs');
    return 'read';
  }

  /** Reads the bytes of a file whose stat cannot prove them unchanged. */
  private observeContentHash(id: RequestId): 'missing' | 'stat' {
    const previousHash = this.graph.contentHash(id)?.fs;
    if (previousHash === undefined) return 'stat';
    let content: string;
    try {
      content = this.cache.fileSystem().readFile(toDiskPath(id));
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.recordMissingFile(id);
      return 'missing';
    }

    const nextHash = hashContent(content);
    if (previousHash === nextHash) return 'stat';

    this.graph.recordContentHash(id, 'fs', nextHash);
    this.recordFileChange(id);
    this.graph.forgetNodeEdges(this.cache.cacheKey(id));
    this.graph.expectSynchronization(
      id,
      'loaded',
      this.graph.contentHash(id)?.loaded,
      nextHash
    );
    return 'stat';
  }

  private recordMissingFile(id: RequestId): void {
    this.recordFileChange(id);
    this.graph.forgetNodeEdges(this.cache.cacheKey(id));
  }

  /**
   * Records the revision `content` of `id` from `source`. Evicts the entries
   * of `id` when the revision is new or `dependencyChanged`, and gives the
   * file a new generation when its own bytes changed (rules 1 and 3).
   */
  private acceptRevision(
    id: RequestId,
    content: string,
    source: ContentSource,
    knownHash?: string,
    dependencyChanged = false
  ): { contentChanged: boolean } {
    const existing = this.graph.contentHash(id);
    const previousHash = existing?.[source];
    const newHash = knownHash ?? hashContent(content);
    const otherSource = source === 'fs' ? 'loaded' : 'fs';
    const otherHash = existing?.[otherSource];
    const pendingSynchronization = this.graph.pendingSynchronization(id);
    const isExpectedSynchronization =
      previousHash !== newHash &&
      pendingSynchronization?.source === source &&
      pendingSynchronization.hash === newHash;
    const contentChanged =
      previousHash === undefined
        ? otherHash !== undefined &&
          otherHash !== newHash &&
          !isExpectedSynchronization
        : previousHash !== newHash && !isExpectedSynchronization;

    if (!contentChanged && !dependencyChanged) {
      if (previousHash !== newHash) {
        this.graph.recordContentHash(id, source, newHash, false, content);
      }
      return { contentChanged };
    }

    const isLoaderOutput =
      contentChanged &&
      !dependencyChanged &&
      source === 'loaded' &&
      this.isKnownLoaderOutput(id, previousHash, otherHash);
    this.graph.recordContentHash(id, source, newHash, false, content);
    if (contentChanged && !isLoaderOutput) {
      cacheLogger('content has changed, invalidate all for %s', id);
      this.recordFileChange(id);
      this.graph.forgetNodeEdges(this.cache.cacheKey(id));
      this.graph.expectSynchronization(id, otherSource, otherHash, newHash);
    } else {
      cacheLogger(
        isLoaderOutput
          ? 'loader output of %s, evict its own entries'
          : 'dependency of %s has changed, evict its own entries',
        id
      );
      this.evictFile(id);
      if (contentChanged) {
        this.graph.forgetNodeEdges(this.cache.cacheKey(id));
      }
    }
    return { contentChanged };
  }

  /**
   * Whether a new loader revision of `id` is no news for its importers (rule
   * 3). A loader before wyw (Storybook's react-docgen-loader) can make the
   * loaded code of a file differ from the bytes consumers read from disk.
   * While the disk still has the recorded bytes, that is no news for them
   * (#422) when it is the first loader revision of a file that never changed,
   * or when the previous loader revision came from other disk bytes: then the
   * new one follows a disk edit the graph already recorded. After
   * invalidateForFile, the recorded disk hash may come from bytes that only
   * later consumers read, so the loader output stays news.
   */
  private isKnownLoaderOutput(
    id: RequestId,
    previousHash: string | undefined,
    diskHash: string | undefined
  ): boolean {
    const isFirstRevision =
      previousHash === undefined &&
      this.graph.changedAt(toDiskPath(id)) === undefined;
    const previousDiskHash =
      previousHash === undefined
        ? undefined
        : this.cache.loadedSources().diskHashOf(id);
    const followsDiskEdit =
      previousDiskHash !== undefined && previousDiskHash !== diskHash;
    return (
      (isFirstRevision || followsDiskEdit) &&
      !this.graph.isExplicit(id) &&
      hashDiskContent(this.cache.fileSystem(), id) === diskHash
    );
  }
}
