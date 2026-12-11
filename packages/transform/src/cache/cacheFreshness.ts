import { asCacheKey, toDiskPath, toRequestId, type CacheKey } from './cacheKey';
import type { TransformCacheEpoch } from './cacheLifecycle';
import { hashDiskContent } from './diskContent';
import type { CacheFileSystem } from './fileSystem';
import type { LoadedSources } from './loadedSource';
import { ModuleGraph, type GraphFacets } from './moduleGraph';
import {
  createDependencySnapshot,
  type IBaseCachedEntrypoint,
  isEntrypointGraphIncomplete,
} from './cacheTypes';
import { hashContent } from '../utils/contentHash';

export interface PendingUnknownGraph {
  dependencies: Set<string>;
  recoveryToken: object;
  sourceHash: string;
}

/** What the graph found about the source of a new entrypoint. */
export interface EntrypointObservation {
  changed: boolean;
  /** The loaded code, or the file on disk; nothing if it cannot be read. */
  code: string | undefined;
  /** The loader output that the cache kept for these disk bytes. */
  reusableLoadedCode: string | undefined;
  unknownDependencyGraphs: Set<string>;
}

export abstract class CacheFreshness<
  TEntrypoint extends IBaseCachedEntrypoint,
> {
  /** @internal The owner of every freshness store of this cache. */
  protected readonly graph: ModuleGraph<TEntrypoint>;

  protected readonly loadedSources: LoadedSources;

  protected readonly publishedEntrypoints: Set<string>;

  protected constructor(
    loadedSources: LoadedSources,
    publishedEntrypoints: Set<string>
  ) {
    this.loadedSources = loadedSources;
    this.publishedEntrypoints = publishedEntrypoints;
    // A subclass may declare these fields again after this constructor, so
    // the graph reads them at each use.
    this.graph = new ModuleGraph({
      cacheKey: (id) => this.saltedKey(id),
      canTraverseUnknownGraph: (id, token) =>
        this.canTraverseUnknownGraph(id, token),
      facets: () => this.graphFacets(),
      fileSystem: () => this.fileSystem,
      invalidateCache: (kind, id) => this.invalidateCache(kind, id),
      loadedSources: () => this.loadedSources,
      publishedEntrypoints: () => this.publishedEntrypoints,
      recordTraversal: (id, token) => this.recordGraphTraversal(id, token),
    });
  }

  /** @internal */
  public abstract readonly fileSystem: CacheFileSystem;

  /** @internal The public maps of the cache, as its fields hold them now. */
  protected abstract graphFacets(): GraphFacets<TEntrypoint>;

  /** @internal */
  protected abstract assertEpoch(epoch: TransformCacheEpoch): void;

  /** @internal */
  protected abstract canTraverseUnknownGraph(
    filename: string,
    graphTraversalToken?: object
  ): boolean;

  /** @internal */
  protected abstract recordGraphTraversal(
    filename: string,
    graphTraversalToken: object
  ): void;

  /** @internal */
  protected abstract deletePendingUnknownGraph(filename: string): void;

  /** @internal */
  protected abstract getCurrentEpoch(): TransformCacheEpoch;

  /** @internal */
  protected abstract getKey(key: string): string;

  /** @internal */
  public abstract getKeySalt(): string | null;

  /** @internal */
  protected abstract getPendingUnknownGraph(
    filename: string
  ): PendingUnknownGraph | undefined;

  /** @internal */
  protected abstract invalidateCache(
    cacheName: 'barrelManifests' | 'entrypoints' | 'exports',
    key: string
  ): void;

  /** @internal */
  protected abstract validateGraphTraversal(
    filename: string,
    graphTraversalToken?: object
  ): void;

  protected clearFreshness(
    cacheName: 'barrelManifests' | 'entrypoints' | 'exports' | 'all',
    key?: string
  ): void {
    this.graph.forgetFacets(
      cacheName === 'all' ? undefined : cacheName,
      key === undefined ? undefined : this.saltedKey(key)
    );
  }

  protected clearFreshnessForKeySalt(): void {
    this.graph.resetForKeySalt();
  }

  protected clearPendingContentHashSynchronizations(): void {
    this.graph.clearPendingSynchronizations();
  }

  protected forgetCacheValue(
    cacheName: 'barrelManifests' | 'entrypoints' | 'exports',
    key: string
  ): void {
    this.graph.forgetFingerprint(toRequestId(key));
    if (cacheName === 'entrypoints') {
      this.graph.forgetNodeEdges(this.saltedKey(key));
    }
    this.clearFreshness(cacheName, key);
  }

  protected migrateFreshnessKeys(remap: (key: string) => string): void {
    this.graph.migrateKeys(remap);
  }

  protected onEntrypointsCleared(): void {
    this.graph.forgetEntrypoints();
  }

  protected recordCachePublication(
    cacheName: 'barrelManifests' | 'entrypoints' | 'exports',
    key: string,
    value: unknown
  ): void {
    if (cacheName === 'entrypoints') {
      this.graph.recordPublication(this.saltedKey(key), value);
    } else {
      this.graph.recordFacet(
        this.saltedKey(key),
        cacheName,
        new Map(),
        this.graph.generation()
      );
    }
    if (value && typeof value === 'object' && 'initialCode' in value) {
      const entrypoint = value as {
        initialCode?: unknown;
        originalCode?: unknown;
      };
      const isLoaded = typeof entrypoint.initialCode === 'string';
      const source = isLoaded ? 'loaded' : 'fs';
      let resolvedCode: string | undefined;
      if (isLoaded) {
        resolvedCode = entrypoint.initialCode as string;
      } else if (typeof entrypoint.originalCode === 'string') {
        resolvedCode = entrypoint.originalCode;
      }

      if (typeof resolvedCode === 'string') {
        this.graph.recordContentHash(
          toRequestId(key),
          source,
          hashContent(resolvedCode),
          true,
          resolvedCode
        );
        return;
      }

      const diskHash = hashDiskContent(this.fileSystem, key) ?? hashContent('');
      this.graph.recordContentHash(toRequestId(key), source, diskHash, true);
      return;
    }

    if (cacheName === 'barrelManifests' || cacheName === 'exports') {
      const diskHash = hashDiskContent(this.fileSystem, key) ?? hashContent('');
      this.graph.recordContentHash(toRequestId(key), 'fs', diskHash, true);
    }
  }

  protected resetFreshness(): void {
    this.graph.resetForRecovery();
  }

  /** @internal Recover preceding loader output after dependency invalidation. */
  public getLoadedCode(filename: string, diskCode: string): string | undefined {
    return this.loadedSources.get(filename, hashContent(diskCode));
  }

  protected snapshotEntrypointDependencies(
    filename: string,
    entrypoint: TEntrypoint
  ): void {
    if (isEntrypointGraphIncomplete(entrypoint)) {
      // An unfinished entrypoint's dependency maps may be incomplete: keep a
      // snapshot from an earlier completed generation instead.
      return;
    }

    this.graph.recordNodeEdges(
      this.saltedKey(filename),
      createDependencySnapshot(
        entrypoint,
        this.graph.entrypointGeneration(entrypoint) ?? 0
      )
    );
  }

  protected snapshotReplacedEntrypoint(
    key: string,
    previous: TEntrypoint | undefined,
    value: TEntrypoint
  ): void {
    if (previous && previous !== value) {
      this.snapshotEntrypointDependencies(key, previous);
      // A value without a generation that replaces `previous` takes its
      // generation, so a change between the two publications stays visible.
      this.graph.giveEntrypointGeneration(
        value,
        this.graph.entrypointGeneration(previous) ?? 0
      );
    }
  }

  /**
   * Evicts the entries of every request of the file of `filename`, with or
   * without a `?query` or a `#hash`. Each request keeps its own cursor.
   */
  public invalidateForFile(filename: string): void {
    this.graph.invalidateFile(toRequestId(filename), this.getKeySalt());
  }

  protected markInvalidated(filename: string): void {
    this.graph.markInvalidated(toRequestId(filename));
  }

  public consumeInvalidation(filename: string): boolean {
    return this.graph.consumeInvalidation(toRequestId(filename));
  }

  /**
   * Whether `content` of `filename` from `source` or the closure of its
   * module changed since the cache saw them. What is stale is evicted.
   * `dependencyChangeMemo` is no longer read.
   */
  public invalidateIfChanged(
    filename: string,
    content: string,
    previousVisitedFiles?: Set<string>,
    source: 'fs' | 'loaded' = 'loaded',
    changedFiles = new Set<string>(),
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    dependencyChangeMemo = new Map<string, boolean>(),
    forceContentCheck = false
  ): boolean {
    if (changedFiles.has(filename)) return true;
    return this.graph.checkSource(toRequestId(filename), content, source, {
      force: forceContentCheck,
      unknownDependencyGraphs: new Set(),
      visited: previousVisitedFiles,
    });
  }

  public invalidateIfChangedWithDetails(
    filename: string,
    content: string,
    source?: 'fs' | 'loaded',
    graphTraversalToken?: object
  ): { changed: boolean; unknownDependencyGraphs: Set<string> };

  /** @internal An explicit epoch may only come from a transform attempt. */
  public invalidateIfChangedWithDetails(
    filename: string,
    content: string,
    source: 'fs' | 'loaded' | undefined,
    graphTraversalToken: object | undefined,
    epoch: TransformCacheEpoch
  ): { changed: boolean; unknownDependencyGraphs: Set<string> };

  public invalidateIfChangedWithDetails(
    filename: string,
    content: string,
    source: 'fs' | 'loaded' = 'loaded',
    graphTraversalToken?: object,
    epoch: TransformCacheEpoch = this.getCurrentEpoch()
  ): { changed: boolean; unknownDependencyGraphs: Set<string> } {
    return this.confirmSource(
      filename,
      content,
      source,
      graphTraversalToken,
      epoch
    );
  }

  /**
   * @internal The source of a new entrypoint of `filename`: `loadedCode`, or
   * the file on disk, and whether it or the closure of its module changed.
   */
  public observeEntrypoint(
    filename: string,
    loadedCode: string | undefined,
    graphTraversalToken: object | undefined,
    epoch: TransformCacheEpoch
  ): EntrypointObservation {
    const code = loadedCode ?? this.graph.readSource(toRequestId(filename));
    if (code === undefined) {
      return {
        changed: false,
        code,
        reusableLoadedCode: undefined,
        unknownDependencyGraphs: new Set(),
      };
    }

    const reusableLoadedCode =
      loadedCode === undefined ? this.getLoadedCode(filename, code) : undefined;
    return {
      ...this.confirmSource(
        filename,
        code,
        loadedCode === undefined ? 'fs' : 'loaded',
        graphTraversalToken,
        epoch
      ),
      code,
      reusableLoadedCode,
    };
  }

  /**
   * @internal Records the source of `filename` that a parse produced, and
   * whether it or the closure of its module changed.
   */
  public confirmSource(
    filename: string,
    content: string,
    source: 'fs' | 'loaded',
    graphTraversalToken: object | undefined,
    epoch: TransformCacheEpoch
  ): { changed: boolean; unknownDependencyGraphs: Set<string> } {
    this.assertEpoch(epoch);
    this.validateGraphTraversal(filename, graphTraversalToken);

    const pendingUnknownGraph = this.getPendingUnknownGraph(filename);
    const sourceHash = hashContent(content);
    const unknownDependencyGraphs = new Set<string>();
    if (pendingUnknownGraph) {
      if (pendingUnknownGraph.sourceHash !== sourceHash) {
        this.deletePendingUnknownGraph(filename);
      } else if (pendingUnknownGraph.recoveryToken !== graphTraversalToken) {
        pendingUnknownGraph.dependencies.forEach((dependency) => {
          unknownDependencyGraphs.add(dependency);
        });
      }
    }

    const changed = this.graph.checkSource(
      toRequestId(filename),
      content,
      source,
      {
        knownHash: sourceHash,
        token: graphTraversalToken,
        unknownDependencyGraphs,
      }
    );
    return { changed, unknownDependencyGraphs };
  }

  /**
   * @internal Whether the cached entrypoint of `filename` is current: the
   * graph observes the closure of its module and evicts what is stale first.
   */
  public isEntrypointCurrent(filename: string): boolean {
    const id = toRequestId(filename);
    this.graph.observeNode(id);
    return (
      this.graph.facet({ id, salt: this.getKeySalt() }, 'entrypoints') !==
      undefined
    );
  }

  /**
   * @internal Gives `entrypoint` its generation in the graph of this cache:
   * the generation of `source` there, or the clock for a new entrypoint.
   */
  public giveEntrypointGeneration(entrypoint: object, source?: object): void {
    this.graph.giveEntrypointGeneration(
      entrypoint,
      source === undefined
        ? this.graph.generation()
        : this.graph.entrypointGeneration(source) ?? 0
    );
  }

  public setCacheDependencies(
    cacheName: 'barrelManifests' | 'exports',
    key: string,
    dependencies: Iterable<string>
  ): void {
    // The cache checks these files only when it checks the file of `key`.
    const edges = new Map(
      [...dependencies]
        .filter((dependency) => dependency.length > 0)
        .map((dependency) => [toRequestId(dependency), 'invalidation' as const])
    );
    const node = this.saltedKey(key);
    this.graph.recordFacet(
      node,
      cacheName,
      edges,
      this.graph.facetGeneration(node, cacheName) ?? this.graph.generation()
    );
  }

  /** @internal Cache writes must be fenced by a transform attempt's epoch. */
  public publishCacheDependencies(
    epoch: TransformCacheEpoch,
    cacheName: 'barrelManifests' | 'exports',
    key: string,
    dependencies: Iterable<string>
  ): void {
    this.assertEpoch(epoch);
    this.setCacheDependencies(cacheName, key, dependencies);
  }

  /**
   * Whether the file of `filename` changed on disk since the cache saw it.
   * Without `strippedFilename` the cache reads `filename` without its `?query`
   * and `#hash`. A caller that passes it names the path on disk to read.
   */
  public checkFreshness(filename: string, strippedFilename?: string): boolean {
    return this.graph.checkFile(
      toRequestId(filename),
      toDiskPath(filename, strippedFilename)
    );
  }

  /** @internal `getKey` as a branded key; a subclass may override `getKey`. */
  private saltedKey(key: string): CacheKey {
    return asCacheKey(this.getKey(key));
  }
}
