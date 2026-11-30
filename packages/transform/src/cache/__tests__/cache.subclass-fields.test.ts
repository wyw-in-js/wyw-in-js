import { TransformCacheCollection } from '../../cache';
import { MemoryFileSystem } from '../../__tests__/__utils__/memoryFileSystem';
import type { IBaseCachedEntrypoint } from '../cacheTypes';
import { LoadedSources } from '../loadedSource';

const FILE = '/p/x.ts';
const QUERY_VARIANT = '/p/x.ts?inline';

const createFileSystem = () => new MemoryFileSystem({ [FILE]: 'raw' });

class CacheWithOwnFields extends TransformCacheCollection<IBaseCachedEntrypoint> {
  public readonly exports = new Map<string, string[]>();

  protected readonly loadedSources = new LoadedSources();
}

describe('a subclass of TransformCacheCollection that declares a field again', () => {
  it('reads the loaded code that the cache recorded into its own loadedSources', () => {
    const cache = new CacheWithOwnFields({
      fileSystem: createFileSystem(),
    });
    cache.add('entrypoints', FILE, {
      dependencies: new Map(),
      initialCode: 'loaded',
    });

    expect(cache.getLoadedCode(FILE, 'raw')).toBe('loaded');

    cache.clear('entrypoints');

    expect(cache.getLoadedCode(FILE, 'raw')).toBeUndefined();
  });

  it('evicts the ?query variants of a file from its own exports map', () => {
    const cache = new CacheWithOwnFields({ fileSystem: createFileSystem() });
    cache.add('exports', FILE, ['value']);
    cache.add('exports', QUERY_VARIANT, ['value']);

    cache.invalidateForFile(FILE);

    expect([
      cache.has('exports', FILE),
      cache.has('exports', QUERY_VARIANT),
    ]).toEqual([false, false]);
  });
});
