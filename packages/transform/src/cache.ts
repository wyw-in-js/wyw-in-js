import { logger } from '@wyw-in-js/shared';

import {
  CacheLifecycle,
  type TransformCacheEpoch,
} from './cache/cacheLifecycle';
import {
  type IBaseCachedEntrypoint,
  isEntrypointGraphIncomplete,
} from './cache/cacheTypes';
import {
  FileScopedStore,
  type FileScopedStoreToken,
} from './cache/fileScopedStore';
import { type CacheFileSystem, nodeFileSystem } from './cache/fileSystem';
import type { BarrelManifestCacheEntry } from './transform/barrelManifest.types';
import type { Entrypoint } from './transform/Entrypoint';
import type { IEvaluatedEntrypoint } from './transform/EvaluatedEntrypoint';
import { currentPipelineObserver } from './telemetry/observer';
import { getFileIdx } from './utils/getFileIdx';

interface ICaches<TEntrypoint extends IBaseCachedEntrypoint> {
  barrelManifests: Map<string, BarrelManifestCacheEntry>;
  entrypoints: Map<string, TEntrypoint>;
  /** @internal Cache views must be created by transform internals. */
  epochOwner: TransformCacheCollection<IBaseCachedEntrypoint>;
  exports: Map<string, string[]>;
  /**
   * @internal How the cache and its readers read the disk: the adapter of
   * `epochOwner` when omitted, else the disk of this process.
   */
  fileSystem: CacheFileSystem;
}

type MapValue<T> = T extends Map<string, infer V> ? V : never;

const cacheLogger = logger.extend('cache');
const cacheNames = ['barrelManifests', 'entrypoints', 'exports'] as const;
type CacheNames = (typeof cacheNames)[number];

const loggers = cacheNames.reduce(
  (acc, key) => ({
    ...acc,
    [key]: cacheLogger.extend(key),
  }),
  {} as Record<CacheNames, typeof logger>
);

export class TransformCacheCollection<
  TEntrypoint extends IBaseCachedEntrypoint = Entrypoint | IEvaluatedEntrypoint,
> extends CacheLifecycle<TEntrypoint> {
  public readonly barrelManifests: Map<string, BarrelManifestCacheEntry>;

  public readonly entrypoints: Map<string, TEntrypoint>;

  public readonly exports: Map<string, string[]>;

  /** @internal */
  public readonly fileSystem: CacheFileSystem;

  private readonly fileScopedStores = new Map<
    FileScopedStoreToken<unknown>,
    FileScopedStore<unknown>
  >();

  constructor(caches: Partial<ICaches<TEntrypoint>> = {}) {
    super(caches.epochOwner);
    this.fileSystem =
      caches.fileSystem ?? caches.epochOwner?.fileSystem ?? nodeFileSystem;
    this.barrelManifests = caches.barrelManifests || new Map();
    this.entrypoints = caches.entrypoints || new Map();
    this.entrypoints.forEach((_value, key) =>
      this.publishedEntrypoints.add(key)
    );
    this.exports = caches.exports || new Map();
  }

  /**
   * @internal The store of entries that other layers compute per file. It
   * lives as long as this collection and forgets a file in invalidateForFile.
   */
  public fileScopedStore<TValue>(
    token: FileScopedStoreToken<TValue>
  ): FileScopedStore<TValue> {
    let store = this.fileScopedStores.get(token);
    if (!store) {
      store = new FileScopedStore();
      this.fileScopedStores.set(token, store);
    }

    return store as FileScopedStore<TValue>;
  }

  // Module ids, as the eval runner loads them (with a `?query`), with a runtime
  // fallback at or below them in an evaluation. Their exports are not served
  // from this cache to the runner. A mark only goes away with the whole
  // `entrypoints` map, so it outlives every cached exports of its module.
  private readonly runtimeFallbackMarks = new Set<string>();

  /** @internal Marks modules whose evaluation reached a runtime fallback. */
  public markRuntimeFallbackModules(ids: readonly string[]): void {
    ids.forEach((id) => this.runtimeFallbackMarks.add(id));
  }

  /** @internal */
  public hasRuntimeFallbackMark(id: string): boolean {
    return this.runtimeFallbackMarks.has(id);
  }

  public invalidateForFile(filename: string): void {
    super.invalidateForFile(filename);
    this.fileScopedStores.forEach((store) => store.forgetFile(filename));
  }

  protected clearAllCachesForRecovery(): void {
    this.clear('all');
  }

  protected clearCachesForKeySaltChange(reason: string): void {
    const observer = currentPipelineObserver();
    observer.recordCacheClear(
      'barrelManifests',
      reason,
      this.barrelManifests.size
    );
    this.barrelManifests.clear();
    observer.recordCacheClear('entrypoints', reason, this.entrypoints.size);
    this.entrypoints.clear();
    this.runtimeFallbackMarks.clear();
    this.publicationVersion += 1;
    observer.recordCacheClear('exports', reason, this.exports.size);
    this.exports.clear();
  }

  // Bumped on every write to the entrypoints map. Per-step fences compare it
  // before paying for a keyed lookup of their expected publication.
  private publicationVersion = 0;

  /** @internal */
  public getPublicationVersion(): number {
    return this.publicationVersion;
  }

  protected getEntrypoint(filename: string): TEntrypoint | undefined {
    return this.get('entrypoints', filename);
  }

  protected hasPublishedEntrypoint(
    filename: string,
    publishedEntrypoint: TEntrypoint
  ): boolean {
    return this.get('entrypoints', filename) === publishedEntrypoint;
  }

  protected invalidateCache(cacheName: CacheNames, key: string): void {
    this.invalidate(cacheName, key);
  }

  protected migrateCacheKeys(remap: (key: string) => string): void {
    this.publicationVersion += 1;
    const migrate = <TValue>(cache: Map<string, TValue>) => {
      const entries = Array.from(cache.entries());
      cache.clear();
      entries.forEach(([key, value]) => {
        cache.set(remap(key), value);
      });
    };

    migrate(this.barrelManifests);
    migrate(this.entrypoints);
    migrate(this.exports);
  }

  public add<
    TCache extends CacheNames,
    TValue extends MapValue<ICaches<TEntrypoint>[TCache]>,
  >(cacheName: TCache, key: string, value: TValue): void {
    const cache = this[cacheName] as Map<string, TValue>;
    const cacheKey = this.getKey(key);
    loggers[cacheName]('%s:add %s %f', getFileIdx(key), key, () => {
      if (value === undefined) {
        return cache.has(cacheKey) ? 'removed' : 'noop';
      }
      if (!cache.has(cacheKey)) return 'added';
      return cache.get(cacheKey) === value ? 'unchanged' : 'updated';
    });

    if (cacheName === 'entrypoints') {
      this.publicationVersion += 1;
    }

    if (value === undefined) {
      cache.delete(cacheKey);
      this.forgetCacheValue(cacheName, key);
      return;
    }

    if (cacheName === 'entrypoints') {
      this.snapshotReplacedEntrypoint(
        key,
        cache.get(cacheKey) as TEntrypoint | undefined,
        value as unknown as TEntrypoint
      );
    }

    this.clearFreshness(cacheName, key);
    cache.set(cacheKey, value);

    if (
      cacheName === 'entrypoints' &&
      !isEntrypointGraphIncomplete(value as unknown as IBaseCachedEntrypoint)
    ) {
      this.completeUnknownGraphRecovery(key);
    }
    this.recordCachePublication(cacheName, key, value);
  }

  /** @internal Cache writes must be fenced by a transform attempt's epoch. */
  public publish<
    TCache extends CacheNames,
    TValue extends MapValue<ICaches<TEntrypoint>[TCache]>,
  >(
    epoch: TransformCacheEpoch,
    cacheName: TCache,
    key: string,
    value: TValue
  ): void {
    this.assertEpoch(epoch);
    this.add(cacheName, key, value);
  }

  /** @internal Atomically replace a transform attempt's observed value. */
  public replacePublished<
    TCache extends CacheNames,
    TValue extends MapValue<ICaches<TEntrypoint>[TCache]>,
  >(
    epoch: TransformCacheEpoch,
    cacheName: TCache,
    key: string,
    expected: TValue | undefined,
    value: TValue | undefined
  ): boolean {
    this.assertEpoch(epoch);
    const cache = this[cacheName] as Map<string, TValue>;
    if (cache.get(this.getKey(key)) !== expected) return false;
    this.add(cacheName, key, value as TValue);
    return true;
  }

  /** @internal Atomically evict a transform attempt's observed value. */
  public invalidatePublished<
    TCache extends CacheNames,
    TValue extends MapValue<ICaches<TEntrypoint>[TCache]>,
  >(
    epoch: TransformCacheEpoch,
    cacheName: TCache,
    key: string,
    expected: TValue | undefined
  ): boolean {
    this.assertEpoch(epoch);
    const cache = this[cacheName] as Map<string, TValue>;
    if (cache.get(this.getKey(key)) !== expected) return false;
    this.invalidate(cacheName, key);
    return true;
  }

  public clear(cacheName: CacheNames | 'all'): void {
    if (cacheName === 'all') {
      cacheNames.forEach((name) => {
        this.clear(name);
      });
      return;
    }

    loggers[cacheName]('clear');
    if (cacheName === 'entrypoints') {
      this.publicationVersion += 1;
    }
    const cache = this[cacheName] as Map<string, unknown>;
    currentPipelineObserver().recordCacheClear(
      cacheName,
      'explicit',
      cache.size
    );
    cache.clear();
    if (cacheName === 'entrypoints') {
      this.runtimeFallbackMarks.clear();
      this.recordEntrypointsCleared();
      this.onEntrypointsCleared();
    }
    this.clearFreshness(cacheName);
  }

  public delete(cacheName: CacheNames, key: string): void {
    this.invalidate(cacheName, key);
  }

  /** @internal Cache writes must be fenced by a transform attempt's epoch. */
  public removePublished(
    epoch: TransformCacheEpoch,
    cacheName: CacheNames,
    key: string
  ): void {
    this.assertEpoch(epoch);
    this.delete(cacheName, key);
  }

  public get<
    TCache extends CacheNames,
    TValue extends MapValue<ICaches<TEntrypoint>[TCache]>,
  >(cacheName: TCache, key: string): TValue | undefined {
    const cache = this[cacheName] as Map<string, TValue>;
    const result = cache.get(this.getKey(key));
    loggers[cacheName]('get', key, result === undefined ? 'miss' : 'hit');
    currentPipelineObserver().recordCacheRequest(
      cacheName,
      'get',
      result !== undefined
    );
    return result;
  }

  public has(cacheName: CacheNames, key: string): boolean {
    const cache = this[cacheName] as Map<string, unknown>;
    const result = cache.has(this.getKey(key));
    loggers[cacheName]('has', key, result);
    currentPipelineObserver().recordCacheRequest(cacheName, 'has', result);
    return result;
  }

  public invalidate(cacheName: CacheNames, key: string): void {
    const cache = this[cacheName] as Map<string, unknown>;
    const cacheKey = this.getKey(key);
    if (!cache.has(cacheKey)) return;

    loggers[cacheName]('invalidate', key);
    if (cacheName === 'entrypoints') {
      this.publicationVersion += 1;
      this.snapshotEntrypointDependencies(
        key,
        cache.get(cacheKey) as TEntrypoint
      );
    }
    cache.delete(cacheKey);
    currentPipelineObserver().recordCacheClear(cacheName, 'invalidate', 1);
    this.clearFreshness(cacheName, key);
  }
}

export { CacheKeySaltBusyError } from './cache/cacheLifecycle';
export type { TransformCacheEpoch } from './cache/cacheLifecycle';
