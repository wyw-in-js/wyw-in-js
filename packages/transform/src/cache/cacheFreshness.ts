import { logger } from '@wyw-in-js/shared';

import {
  asCacheKey,
  toDiskPath,
  toRequestId,
  type CacheKey,
  type RequestId,
} from './cacheKey';
import type { TransformCacheEpoch } from './cacheLifecycle';
import { hashDiskContent } from './diskContent';
import type { CacheFileSystem } from './fileSystem';
import { isFileStatUnchanged, readFileStat, type FileStat } from './fileStat';
import type { LoadedSources } from './loadedSource';
import { ModuleGraph, type GraphFacets } from './moduleGraph';
import {
  createDependencySnapshot,
  getEffectiveInvalidationDependencies,
  type IBaseCachedEntrypoint,
  isEntrypointGraphIncomplete,
  isMissingFileError,
  type DependencyToCheck,
} from './cacheTypes';
import { hashContent } from '../utils/contentHash';

const cacheLogger = logger.extend('cache');

export interface PendingUnknownGraph {
  dependencies: Set<string>;
  recoveryToken: object;
  sourceHash: string;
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
      facets: () => this.graphFacets(),
      fileSystem: () => this.fileSystem,
      loadedSources: () => this.loadedSources,
      publishedEntrypoints: () => this.publishedEntrypoints,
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
  protected abstract deletePendingUnknownGraph(filename: string): void;

  /** @internal */
  protected abstract getCurrentEpoch(): TransformCacheEpoch;

  /** @internal */
  protected abstract getEntrypoint(filename: string): TEntrypoint | undefined;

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
        this.setContentHash(
          toRequestId(key),
          source,
          hashContent(resolvedCode),
          true,
          resolvedCode
        );
        return;
      }

      const diskHash = hashDiskContent(this.fileSystem, key) ?? hashContent('');
      this.setContentHash(toRequestId(key), source, diskHash, true);
      return;
    }

    if (cacheName === 'barrelManifests' || cacheName === 'exports') {
      const diskHash = hashDiskContent(this.fileSystem, key) ?? hashContent('');
      this.setContentHash(toRequestId(key), 'fs', diskHash, true);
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
        this.graph.publicationGeneration(entrypoint) ?? 0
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
      this.graph.inheritPublicationGeneration(value, previous);
    }
  }

  /**
   * Evicts the entries of every request of the file of `filename`, with or
   * without a `?query` or a `#hash`. Each request keeps its own cursor.
   */
  public invalidateForFile(filename: string): void {
    const id = toRequestId(filename);
    const requests = this.graph.fileChanged(
      toDiskPath(filename),
      'explicit',
      this.getKeySalt()
    );
    new Set([id, ...requests]).forEach((request) => {
      this.evictEntries(request);
    });
    this.markInvalidated(id);
  }

  private evictFile(filename: RequestId): void {
    this.evictEntries(filename);
    this.markInvalidated(filename);
  }

  private evictEntries(filename: RequestId): void {
    this.graph.deletePendingSynchronization(filename);
    (['barrelManifests', 'entrypoints', 'exports'] as const).forEach(
      (cacheName) => {
        this.invalidateCache(cacheName, filename);
      }
    );
  }

  private invalidateChangedFile(filename: RequestId): void {
    this.evictFile(filename);
    this.graph.fileChanged(toDiskPath(filename), 'content');
  }

  protected markInvalidated(filename: string): void {
    this.graph.markInvalidated(toRequestId(filename));
  }

  public consumeInvalidation(filename: string): boolean {
    return this.graph.consumeInvalidation(toRequestId(filename));
  }

  public invalidateIfChanged(
    filename: string,
    content: string,
    previousVisitedFiles?: Set<string>,
    source: 'fs' | 'loaded' = 'loaded',
    changedFiles = new Set<string>(),
    dependencyChangeMemo = new Map<string, boolean>(),
    forceContentCheck = false
  ): boolean {
    return this.invalidateIfChangedInternal(
      toRequestId(filename),
      content,
      previousVisitedFiles,
      source,
      changedFiles,
      dependencyChangeMemo,
      forceContentCheck,
      new Set(),
      undefined
    );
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

    const changed = this.invalidateIfChangedInternal(
      toRequestId(filename),
      content,
      undefined,
      source,
      new Set(),
      new Map(),
      false,
      unknownDependencyGraphs,
      graphTraversalToken,
      sourceHash
    );
    return { changed, unknownDependencyGraphs };
  }

  private invalidateIfChangedInternal(
    filename: RequestId,
    content: string,
    previousVisitedFiles: Set<string> | undefined,
    source: 'fs' | 'loaded',
    changedFiles: Set<string>,
    dependencyChangeMemo: Map<string, boolean>,
    forceContentCheck: boolean,
    unknownDependencyGraphs: Set<string>,
    graphTraversalToken?: object,
    knownContentHash?: string
  ): boolean {
    if (changedFiles.has(filename)) return true;

    const visitedFiles = new Set(previousVisitedFiles);
    const fileEntrypoint = this.getEntrypoint(filename);
    let anyDepChanged = false;
    let anyDepGraphUnknown = false;

    if (
      !visitedFiles.has(filename) &&
      (fileEntrypoint ||
        this.graph.nodeEdges(this.saltedKey(filename)) ||
        this.hasCachedDependencies(filename))
    ) {
      visitedFiles.add(filename);
      const invalidateOnDependencyChange = this.getInvalidateOnDependencyChange(
        filename,
        fileEntrypoint
      );
      const dependenciesToCheck = this.getDependenciesToCheck(
        filename,
        fileEntrypoint
      );

      for (const [, dependency] of dependenciesToCheck) {
        const dependencyFilename = dependency.resolved;
        // The loop continues with the next dependency when resolution failed.
        // eslint-disable-next-line no-continue
        if (!dependencyFilename) continue;

        const dependencyChanged = this.didDependencyChange(
          toRequestId(dependencyFilename),
          visitedFiles,
          changedFiles,
          dependencyChangeMemo,
          unknownDependencyGraphs,
          forceContentCheck ||
            invalidateOnDependencyChange?.has(dependencyFilename) ||
            false,
          graphTraversalToken,
          dependency.readOnly === true,
          this.getEntrypointInvalidationVersion(filename, fileEntrypoint)
        );
        if (dependencyChanged && !changedFiles.has(dependencyFilename)) {
          anyDepGraphUnknown = true;
          // Unknown is not evidence of a changed dependency. Keep the active
          // generation so it can complete the graph; the caller still sees
          // the unknown graph and must not reuse it without recovery.
        } else if (
          dependencyChanged &&
          invalidateOnDependencyChange?.has(dependencyFilename)
        ) {
          cacheLogger(
            'dependency affecting output has changed, invalidate all for %s',
            filename
          );
          this.invalidateChangedFile(filename);
          changedFiles.add(filename);
          return true;
        } else if (dependencyChanged) {
          anyDepChanged = true;
        }
      }
    }

    const existing = this.graph.contentHash(filename);
    const previousHash = existing?.[source];
    // The details entry point already hashed these exact bytes for pending
    // graph recovery. Recursive dependency checks still hash their own bytes.
    const newHash = knownContentHash ?? hashContent(content);
    const otherSource = source === 'fs' ? 'loaded' : 'fs';
    const otherHash = existing?.[otherSource];
    const pendingSynchronization = this.graph.pendingSynchronization(filename);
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

    if (contentChanged || anyDepChanged) {
      // A loader before wyw (Storybook's react-docgen-loader) can make the
      // first loaded code of a file differ from the bytes consumers read from
      // disk. While the disk still has those bytes, that is no news for them
      // (#422): replace only the file's own entries, without a change version
      // that evicts its importers. Reported changes keep the versioned path.
      // After invalidateForFile, the recorded disk hash may come from bytes
      // that only later consumers read, so the loader output stays news.
      const isLoaderOutput =
        !anyDepChanged &&
        source === 'loaded' &&
        previousHash === undefined &&
        this.graph.changedAt(toDiskPath(filename)) === undefined &&
        !this.graph.isExplicit(filename) &&
        hashDiskContent(this.fileSystem, filename) === otherHash;
      this.setContentHash(filename, source, newHash, false, content);
      if (isLoaderOutput) {
        cacheLogger('loader output of %s, evict its own entries', filename);
        this.evictFile(filename);
      } else {
        cacheLogger('content has changed, invalidate all for %s', filename);
        this.invalidateChangedFile(filename);
      }
      if (contentChanged) {
        this.forgetEntrypointDependencySnapshot(filename);
        if (!isLoaderOutput) {
          this.graph.expectSynchronization(
            filename,
            otherSource,
            otherHash,
            newHash
          );
        }
      }
      changedFiles.add(filename);
      return true;
    }

    if (previousHash !== newHash) {
      this.setContentHash(filename, source, newHash, false, content);
    }
    return anyDepGraphUnknown;
  }

  private getEntrypointInvalidationVersion(
    filename: RequestId,
    entrypoint?: TEntrypoint
  ): number {
    return entrypoint
      ? this.graph.publicationGeneration(entrypoint) ?? 0
      : this.graph.nodeEdges(this.saltedKey(filename))?.invalidationVersion ??
          this.graph.generation();
  }

  private getDependenciesToCheck(
    filename: RequestId,
    fileEntrypoint?: TEntrypoint
  ): Map<string, DependencyToCheck> {
    const dependenciesToCheck = new Map<string, DependencyToCheck>();
    const graphDependencies = new Set<string>();
    const snapshot = this.graph.nodeEdges(this.saltedKey(filename));
    const graphMayBeIncomplete = isEntrypointGraphIncomplete(fileEntrypoint);
    const sources =
      fileEntrypoint && graphMayBeIncomplete && snapshot
        ? [snapshot, fileEntrypoint]
        : [fileEntrypoint ?? snapshot];

    for (const [sourceIndex, source] of sources.entries()) {
      for (const [key, dependency] of source?.dependencies ?? []) {
        const graphKey = sources.length === 1 ? key : `${sourceIndex}:${key}`;
        dependenciesToCheck.set(graphKey, { resolved: dependency.resolved });
        if (dependency.resolved) {
          graphDependencies.add(dependency.resolved);
        }
      }

      for (const [key, dependency] of source?.invalidationDependencies ?? []) {
        const graphKey = sources.length === 1 ? key : `${sourceIndex}:${key}`;
        if (!dependenciesToCheck.has(graphKey)) {
          dependenciesToCheck.set(graphKey, {
            resolved: dependency.resolved,
            readOnly: true,
          });
        }
      }
    }

    for (const dependencyFilename of this.getCachedDependencies(filename)) {
      if (
        ![...dependenciesToCheck.values()].some(
          (dependency) => dependency.resolved === dependencyFilename
        )
      ) {
        dependenciesToCheck.set(dependencyFilename, {
          resolved: dependencyFilename,
          readOnly: true,
        });
      }
    }

    // The same file can be a module-graph edge under one specifier and an
    // invalidation dependency under another; the graph edge wins.
    for (const dependency of dependenciesToCheck.values()) {
      if (dependency.resolved && graphDependencies.has(dependency.resolved)) {
        dependency.readOnly = false;
      }
    }

    return dependenciesToCheck;
  }

  private getInvalidateOnDependencyChange(
    filename: RequestId,
    fileEntrypoint?: TEntrypoint
  ): Set<string> | undefined {
    const snapshot = this.graph.nodeEdges(this.saltedKey(filename));
    return getEffectiveInvalidationDependencies(fileEntrypoint, snapshot);
  }

  private didDependencyChange(
    dependencyFilename: RequestId,
    visitedFiles: Set<string>,
    changedFiles: Set<string>,
    dependencyChangeMemo: Map<string, boolean>,
    unknownDependencyGraphs: Set<string>,
    forceContentCheck = false,
    graphTraversalToken?: object,
    readOnly = false,
    consumerInvalidationVersion = this.graph.generation()
  ): boolean {
    if (changedFiles.has(dependencyFilename)) return true;
    const memoKey = `${forceContentCheck ? 'forced' : 'normal'}\0${
      readOnly ? 'read' : 'graph'
    }\0${consumerInvalidationVersion}\0${dependencyFilename}`;
    const memoized = dependencyChangeMemo.get(memoKey);
    if (memoized !== undefined) return memoized;
    if (visitedFiles.has(dependencyFilename)) return false;

    const diskPath = toDiskPath(dependencyFilename);
    const cachedStat = this.graph.fileStat(dependencyFilename);
    const cachedEntrypoint = this.getEntrypoint(dependencyFilename);
    const hasSnapshot =
      this.graph.nodeEdges(this.saltedKey(dependencyFilename)) !== undefined;
    // A read-only consumer depends on the bytes it actually read, not on
    // an analysis/in-flight module's unfinished imports. Executable edges and
    // evicted previously-published modules still need a complete graph.
    const isReadOnlyLeaf =
      readOnly &&
      (cachedEntrypoint
        ? cachedEntrypoint.isProcessing === true ||
          (cachedEntrypoint.processingStarted === false && !hasSnapshot)
        : !this.publishedEntrypoints.has(this.saltedKey(dependencyFilename)));
    const hasKnownGraph =
      isReadOnlyLeaf ||
      (cachedEntrypoint
        ? !isEntrypointGraphIncomplete(cachedEntrypoint) || hasSnapshot
        : hasSnapshot);
    const allowUnknownGraph = this.canTraverseUnknownGraph(
      dependencyFilename,
      graphTraversalToken
    );
    if (!hasKnownGraph && !allowUnknownGraph) {
      unknownDependencyGraphs.add(dependencyFilename);
    }

    // Another consumer may already have refreshed this file's shared hash.
    // That does not make outputs published before its invalidation current.
    if ((this.graph.changedAt(diskPath) ?? 0) > consumerInvalidationVersion) {
      changedFiles.add(dependencyFilename);
      return true;
    }

    if (cachedStat !== undefined) {
      let currentStat: FileStat;
      try {
        currentStat = readFileStat(this.fileSystem, diskPath);
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
        return this.recordMissingDependency(
          dependencyFilename,
          changedFiles,
          dependencyChangeMemo,
          memoKey
        );
      }

      if (isFileStatUnchanged(currentStat, cachedStat)) {
        const dependencies =
          isReadOnlyLeaf && cachedEntrypoint
            ? new Map<string, DependencyToCheck>()
            : this.getDependenciesToCheck(dependencyFilename, cachedEntrypoint);
        if (
          forceContentCheck &&
          this.didFileContentHashChange(dependencyFilename, changedFiles)
        ) {
          dependencyChangeMemo.set(memoKey, true);
          return true;
        }

        const invalidateOnDependencyChange =
          this.getInvalidateOnDependencyChange(
            dependencyFilename,
            cachedEntrypoint
          );
        const graphIsUnknown =
          !hasKnownGraph ||
          this.graph.contentHash(dependencyFilename)?.fs === undefined;
        if (graphIsUnknown && !allowUnknownGraph) {
          unknownDependencyGraphs.add(dependencyFilename);
        }
        if (
          !cachedEntrypoint &&
          !forceContentCheck &&
          this.didFileContentHashChange(dependencyFilename, changedFiles)
        ) {
          dependencyChangeMemo.set(memoKey, true);
          return true;
        }

        let nestedGraphIsUnknown = false;
        if (dependencies.size > 0) {
          const nextVisitedFiles = new Set(visitedFiles);
          nextVisitedFiles.add(dependencyFilename);
          for (const [, nestedDependency] of dependencies) {
            if (
              nestedDependency.resolved &&
              this.didDependencyChange(
                toRequestId(nestedDependency.resolved),
                nextVisitedFiles,
                changedFiles,
                dependencyChangeMemo,
                unknownDependencyGraphs,
                forceContentCheck ||
                  invalidateOnDependencyChange?.has(
                    nestedDependency.resolved
                  ) ||
                  false,
                graphTraversalToken,
                nestedDependency.readOnly === true,
                this.getEntrypointInvalidationVersion(
                  dependencyFilename,
                  cachedEntrypoint
                )
              )
            ) {
              if (changedFiles.has(nestedDependency.resolved)) {
                this.invalidateChangedFile(dependencyFilename);
                changedFiles.add(dependencyFilename);
                dependencyChangeMemo.set(memoKey, true);
                return true;
              }
              nestedGraphIsUnknown = true;
            }
          }
        }

        if (graphIsUnknown) {
          cacheLogger(
            'dependency graph for %s is unknown, conservatively report as changed',
            dependencyFilename
          );
          dependencyChangeMemo.set(memoKey, !allowUnknownGraph);
          return !allowUnknownGraph;
        }
        dependencyChangeMemo.set(memoKey, nestedGraphIsUnknown);
        return nestedGraphIsUnknown;
      }
    }

    let dependencyContent: string;
    try {
      dependencyContent = this.fileSystem.readFile(diskPath);
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      return this.recordMissingDependency(
        dependencyFilename,
        changedFiles,
        dependencyChangeMemo,
        memoKey
      );
    }

    const invalidated = this.invalidateIfChangedInternal(
      dependencyFilename,
      dependencyContent,
      isReadOnlyLeaf && cachedEntrypoint
        ? new Set([...visitedFiles, dependencyFilename])
        : visitedFiles,
      'fs',
      changedFiles,
      dependencyChangeMemo,
      forceContentCheck,
      unknownDependencyGraphs,
      graphTraversalToken
    );
    const dependencyChanged =
      invalidated || (!hasKnownGraph && !allowUnknownGraph);
    if (!hasKnownGraph) {
      cacheLogger(
        'dependency graph for %s is unknown after content verification, conservatively report as changed',
        dependencyFilename
      );
    }
    dependencyChangeMemo.set(memoKey, dependencyChanged);
    return dependencyChanged;
  }

  private recordMissingDependency(
    filename: RequestId,
    changedFiles: Set<string>,
    memo: Map<string, boolean>,
    memoKey: string
  ): true {
    this.invalidateChangedFile(filename);
    this.forgetEntrypointDependencySnapshot(filename);
    changedFiles.add(filename);
    memo.set(memoKey, true);
    return true;
  }

  private didFileContentHashChange(
    filename: RequestId,
    changedFiles: Set<string>
  ): boolean {
    const previousHash = this.graph.contentHash(filename)?.fs;
    if (previousHash === undefined) return false;
    const diskPath = toDiskPath(filename);

    const recordedFingerprint = this.graph.fileStat(filename)?.fingerprint;
    if (recordedFingerprint) {
      try {
        const { fingerprint } = readFileStat(this.fileSystem, diskPath);
        if (fingerprint === recordedFingerprint) {
          return false;
        }
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
      }
    }

    let content: string;
    try {
      content = this.fileSystem.readFile(diskPath);
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.invalidateChangedFile(filename);
      this.forgetEntrypointDependencySnapshot(filename);
      changedFiles.add(filename);
      return true;
    }

    const nextHash = hashContent(content);
    if (previousHash === nextHash) return false;

    this.setContentHash(filename, 'fs', nextHash);
    this.invalidateChangedFile(filename);
    this.forgetEntrypointDependencySnapshot(filename);
    this.graph.expectSynchronization(
      filename,
      'loaded',
      this.graph.contentHash(filename)?.loaded,
      nextHash
    );
    changedFiles.add(filename);
    return true;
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
    const id = toRequestId(filename);
    const diskPath = toDiskPath(filename, strippedFilename);
    try {
      const currentStat = readFileStat(this.fileSystem, diskPath);
      if (isFileStatUnchanged(currentStat, this.graph.fileStat(id))) {
        return false;
      }

      const content = this.fileSystem.readFile(diskPath);
      this.graph.recordFileStat(id, currentStat);
      return this.invalidateIfChanged(filename, content, undefined, 'fs');
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.invalidateChangedFile(id);
      this.forgetEntrypointDependencySnapshot(id);
      return true;
    }
  }

  private getCachedDependencies(filename: RequestId): Set<RequestId> {
    return this.graph.facetDependencies(this.saltedKey(filename));
  }

  private hasCachedDependencies(filename: RequestId): boolean {
    return this.getCachedDependencies(filename).size > 0;
  }

  private forgetEntrypointDependencySnapshot(filename: RequestId): void {
    this.graph.forgetNodeEdges(this.saltedKey(filename));
  }

  /** @internal `getKey` as a branded key; a subclass may override `getKey`. */
  private saltedKey(key: string): CacheKey {
    return asCacheKey(this.getKey(key));
  }

  private setContentHash(
    filename: RequestId,
    source: 'fs' | 'loaded',
    hash: string,
    isPublication = false,
    loadedCode?: string
  ): void {
    this.graph.recordContentHash(
      filename,
      source,
      hash,
      isPublication,
      loadedCode
    );
  }
}
