import { logger } from '@wyw-in-js/shared';

import { TransformCacheCollection } from '../../cache';
import type { IEvaluatedEntrypoint } from '../../transform/EvaluatedEntrypoint';
import { MemoryFileSystem } from '../../__tests__/__utils__/memoryFileSystem';
import { LoadedSources } from '../loadedSource';

const FILE = '/p/x.ts';
const QUERY_VARIANT = '/p/x.ts?inline';

const createFileSystem = () => new MemoryFileSystem({ [FILE]: 'raw' });

// An evaluated entrypoint written from outside, as the Linaria testkit does.
const evaluatedEntrypoint = (name: string): IEvaluatedEntrypoint => ({
  dependencies: new Map(),
  evaluated: true,
  evaluatedOnly: ['value'],
  exports: { value: 1 },
  generation: 1,
  hasTransformResult: false,
  hasWywMetadata: false,
  ignored: false,
  invalidateOnDependencyChange: new Set(),
  invalidationDependencies: new Map(),
  log: logger,
  name,
  only: ['value'],
  parents: [],
  preevalResult: null,
  seqId: -1,
  transformResultCode: null,
});

class CacheWithOwnFields extends TransformCacheCollection {
  public readonly exports = new Map<string, string[]>();

  protected readonly loadedSources = new LoadedSources();
}

describe('a subclass of TransformCacheCollection that declares a field again', () => {
  it('reads the loaded code that the cache recorded into its own loadedSources', () => {
    const cache = new CacheWithOwnFields({
      fileSystem: createFileSystem(),
    });
    const loaded: IEvaluatedEntrypoint & { initialCode: string } = {
      ...evaluatedEntrypoint(FILE),
      initialCode: 'loaded',
    };

    cache.add('entrypoints', FILE, loaded);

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
