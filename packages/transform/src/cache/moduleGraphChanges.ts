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
 *    with that node's generation; each facet of every node it passes is
 *    compared through its own edges with its own generation.
 * 3. A new revision of the loader output of a file is no news for its
 *    importers while the disk still has the bytes they read: it only evicts
 *    the entries of the file. That holds for the first loader revision of a
 *    file that never changed, and for a revision that only follows a disk
 *    edit the graph already recorded. Other loader output over the same disk
 *    bytes gives the file a new generation.
 *
 * The walk evicts nothing: it returns the latest change below a node, the
 * unknown graphs and the stale facets. The operations that start it give it
 * an observer of the disk through the adapter of the cache (the stat of a
 * file, and its bytes only when the stat moved; rule 1 applies there) and
 * evict the stale facets it found.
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
  FacetKind,
  GraphCacheFields,
  ModuleGraph,
} from './moduleGraph';

const cacheLogger = logger.extend('cache');

type ContentSource = 'fs' | 'loaded';

type Observation = 'missing' | 'read' | 'stat';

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

/** A facet of a node: its edges and the generation it was recorded at. */
interface FacetState {
  readonly edges: FacetEdges;
  readonly generation: number;
  readonly kind: FacetKind;
}

/** What the walk found below the edges of one node. */
interface EdgesVisit {
  /** Each facet of the node with the latest change below its own edges. */
  readonly facets: readonly (FacetState & { readonly latest: number })[];
  readonly latest: number;
  /** An unknown graph below an edge that does not make the node stale. */
  readonly unknown: boolean;
}

/** One walk of the closure of a node. */
interface Walk {
  readonly keyOf: (id: RequestId) => CacheKey;
  readonly memo: Map<string, Visit>;
  /**
   * Observes the file of a node before the walk reads its edges. A walk
   * without it answers from what the graph recorded.
   */
  readonly observe?: (
    id: RequestId,
    readUnfingerprinted: boolean
  ) => Observation;
  /** The facets of the nodes that the walk found stale. */
  readonly stale: Map<RequestId, Set<FacetKind>>;
  readonly token?: object;
  readonly visited: Set<RequestId>;
}

interface VisitOptions {
  /** Read the bytes of the file even if its stat has no fingerprint. */
  readonly force: boolean;
  readonly kind: EdgeKind;
}

const facetKinds: readonly FacetKind[] = [
  'barrelManifests',
  'entrypoints',
  'exports',
];

/** The facets of a node in the order the walk reads their edges. */
const stateKinds: readonly FacetKind[] = [
  'entrypoints',
  'barrelManifests',
  'exports',
];

const noGraphs: ReadonlySet<RequestId> = new Set();

const noEdges: FacetEdges = new Map();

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

/** The edges of all facets of a node: an output edge wins. */
const joinEdges = (facets: readonly FacetState[]): Map<RequestId, EdgeKind> => {
  const edges = new Map<RequestId, EdgeKind>();
  facets.forEach((facet) => {
    facet.edges.forEach((kind, id) => {
      if (kind === 'output' || !edges.has(id)) edges.set(id, kind);
    });
  });
  return edges;
};

/** Records that the walk found the facet `kind` of `id` stale. */
const markStale = (walk: Walk, id: RequestId, kind: FacetKind): void => {
  const kinds = walk.stale.get(id) ?? new Set();
  walk.stale.set(id, kinds.add(kind));
};

/**
 * Adds the unknown graphs that `visit` found to `graphs`: those below the
 * node only while the node does not make the consumer stale.
 */
const collectUnknownGraphs = (
  visit: Visit,
  makesConsumerStale: boolean,
  graphs: Set<string>
): void => {
  if (visit.unknownNode !== undefined) graphs.add(visit.unknownNode);
  if (!makesConsumerStale) {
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
   * closure of its node. Evicts what is stale and returns whether the source
   * or a facet of the node changed, or its graph is unknown.
   */
  public checkSource(
    id: RequestId,
    content: string,
    source: ContentSource,
    check: SourceCheck
  ): boolean {
    const walk = this.createWalk(check);
    const key = walk.keyOf(id);
    const generation = this.nodeGeneration(key, this.entrypoint(id));
    let dependencyChanged = false;
    let facetChanged = false;
    let graphIsUnknown = false;
    if (!walk.visited.has(id)) {
      walk.visited.add(id);
      const edges = this.visitEdges(walk, id, new Set(), {
        force: check.force === true,
        generation,
        unknownGraphs: check.unknownDependencyGraphs,
      });
      edges.facets.forEach((facet) => {
        if (facet.latest <= facet.generation) return;
        facetChanged = true;
        if (facet.kind === 'entrypoints') dependencyChanged = true;
        else markStale(walk, id, facet.kind);
      });
      graphIsUnknown = edges.unknown;
    }

    this.evictStale(walk);
    const { contentChanged } = this.acceptRevision(
      id,
      content,
      source,
      check.knownHash,
      dependencyChanged
    );
    return contentChanged || facetChanged || graphIsUnknown;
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
   * Observes the file of `id` and its closure, and evicts the facets that are
   * stale. Unknown graphs are no evidence of a change and are not reported.
   */
  public observeNode(id: RequestId): void {
    const walk = this.createWalk({ unknownDependencyGraphs: new Set() });
    this.visit(walk, id, new Set(), { force: false, kind: 'output' });
    this.evictStale(walk);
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
      stale: new Map(),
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
    this.evictFacets(id, facetKinds);
  }

  private evictFacets(id: RequestId, kinds: readonly FacetKind[]): void {
    this.graph.deletePendingSynchronization(id);
    kinds.forEach((cacheName) => {
      this.cache.invalidateCache(cacheName, id);
    });
  }

  /** Evicts the stale facets that `walk` found, as they are now. */
  private evictStale(walk: Walk): void {
    walk.stale.forEach((kinds, id) => {
      const facets = this.cache.facets();
      const key = walk.keyOf(id);
      const stale = facetKinds.filter(
        (kind) => kinds.has(kind) && facets[kind].has(key)
      );
      if (stale.length === 0) return;
      cacheLogger('dependency of %s has changed, evict %o', id, stale);
      this.evictFacets(id, stale);
      this.graph.markInvalidated(id);
    });
  }

  private createWalk(check: SourceCheck): Walk {
    return {
      keyOf: (id) => this.cache.cacheKey(id),
      memo: new Map(),
      observe: (id, readUnfingerprinted) =>
        this.observeFile(id, readUnfingerprinted),
      stale: new Map(),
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
   * The generation of the entrypoint of the node `key`: of its value, of the
   * edges kept after it went, or the clock for a node with neither.
   */
  private nodeGeneration(key: CacheKey, entrypoint?: TEntrypoint): number {
    return entrypoint
      ? readEntrypointGeneration(entrypoint) ?? 0
      : this.graph.nodeEdges(key)?.invalidationVersion ??
          this.graph.generation();
  }

  /**
   * The facets of the node `key`: its entrypoint, or the edges kept after it
   * went, and the recorded facets that have a value.
   */
  private facetStates(key: CacheKey): FacetState[] {
    const facets = this.cache.facets();
    const entrypoint = facets.entrypoints.get(key);
    const generationOf = (kind: FacetKind): number | undefined => {
      if (kind !== 'entrypoints') {
        return facets[kind].has(key)
          ? this.graph.facetGeneration(key, kind)
          : undefined;
      }
      return entrypoint !== undefined || this.graph.nodeEdges(key)
        ? this.nodeGeneration(key, entrypoint)
        : undefined;
    };
    return stateKinds.flatMap((kind): FacetState[] => {
      const generation = generationOf(kind);
      if (generation === undefined) return [];
      return [
        {
          edges: this.graph.facetEdges(key, kind) ?? noEdges,
          generation,
          kind,
        },
      ];
    });
  }

  /**
   * Walks the edges of the node `id` from `path`. An edge of its entrypoint
   * whose closure changed after `options.generation` makes the node stale.
   */
  private visitEdges(
    walk: Walk,
    id: RequestId,
    path: ReadonlySet<RequestId>,
    options: {
      readonly force: boolean;
      readonly generation: number;
      readonly unknownGraphs: Set<string>;
    }
  ): EdgesVisit {
    const key = walk.keyOf(id);
    const forced = getEffectiveInvalidationDependencies(
      this.entrypoint(id),
      this.graph.nodeEdges(key)
    );
    const states = this.facetStates(key);
    const entrypointEdges = states.find((facet) => facet.kind === 'entrypoints')
      ?.edges;
    const edges = joinEdges(states);
    const nextPath = new Set(path).add(id);
    const visits = new Map<RequestId, Visit>();
    const visitEdge = (dependency: RequestId, kind: EdgeKind) =>
      (edges.get(dependency) === kind && visits.get(dependency)) ||
      this.visit(walk, dependency, nextPath, {
        force: options.force || (forced?.has(dependency) ?? false),
        kind,
      });

    let latest = 0;
    let unknown = false;
    edges.forEach((kind, dependency) => {
      const visit = visitEdge(dependency, kind);
      visits.set(dependency, visit);
      const makesStale =
        visit.latest > options.generation &&
        (entrypointEdges?.has(dependency) ?? false);
      collectUnknownGraphs(visit, makesStale, options.unknownGraphs);
      latest = max(latest, visit.latest);
      if (visit.unknown && !makesStale) unknown = true;
    });

    const facets = states.map((facet) => {
      let facetLatest = 0;
      facet.edges.forEach((kind, dependency) => {
        facetLatest = max(facetLatest, visitEdge(dependency, kind).latest);
      });
      return { ...facet, latest: facetLatest };
    });
    return { facets, latest, unknown };
  }

  /** Visits the file `id` that an edge of the kind `options.kind` leads to. */
  private visit(
    walk: Walk,
    id: RequestId,
    path: ReadonlySet<RequestId>,
    options: VisitOptions
  ): Visit {
    const ownChange = this.graph.changedAt(toDiskPath(id)) ?? 0;
    if (walk.observe === undefined) {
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

    const visit = this.observeDependency(
      walk,
      walk.observe,
      id,
      path,
      options,
      readOnly
    );
    walk.memo.set(memoKey, visit);
    return visit;
  }

  private observeDependency(
    walk: Walk,
    observe: NonNullable<Walk['observe']>,
    id: RequestId,
    path: ReadonlySet<RequestId>,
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
    const observation = observe(id, options.force || entrypoint === undefined);
    const ownChange = this.graph.changedAt(toDiskPath(id)) ?? 0;
    if (observation === 'missing') {
      return {
        latest: ownChange,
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

    const edges: EdgesVisit =
      isReadOnlyLeaf && entrypoint
        ? {
            facets: this.facetStates(key).map((facet) => ({
              ...facet,
              latest: 0,
            })),
            latest: 0,
            unknown: false,
          }
        : this.visitEdges(walk, id, path, {
            force: options.force,
            generation: this.nodeGeneration(key, entrypoint),
            unknownGraphs: unknownBelow,
          });
    edges.facets.forEach((facet) => {
      if (max(ownChange, facet.latest) > facet.generation) {
        markStale(walk, id, facet.kind);
      }
    });
    const latest = max(ownChange, edges.latest);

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
      unknown: edges.unknown || unknownNode !== undefined,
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
  ): Observation {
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
      } else if (source === 'loaded') {
        // The same loader output over the disk bytes recorded now: other
        // output over them is news (rule 3).
        this.cache.loadedSources().record(id, content, existing?.fs);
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
