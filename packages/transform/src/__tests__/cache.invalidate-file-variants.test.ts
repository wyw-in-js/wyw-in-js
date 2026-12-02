import { logger } from '@wyw-in-js/shared';

import { TransformCacheCollection } from '../cache';
import type { IEvaluatedEntrypoint } from '../transform/EvaluatedEntrypoint';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

const FILE = '/p/x.ts';
const QUERY_VARIANT = '/p/x.ts?inline';
const HASH_VARIANT = '/p/x.ts#b';
const OTHER_FILE = '/p/x.tsx';

const ALL_IDS = [FILE, QUERY_VARIANT, HASH_VARIANT, OTHER_FILE];
const CACHE_NAMES = ['barrelManifests', 'entrypoints', 'exports'] as const;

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

const createFilledCache = (salt: string | null): TransformCacheCollection => {
  const cache = new TransformCacheCollection({
    fileSystem: new MemoryFileSystem({
      [FILE]: 'export const value = 1;\n',
      [OTHER_FILE]: 'export const value = 2;\n',
    }),
  });
  cache.setKeySalt(salt);
  ALL_IDS.forEach((id) => {
    cache.add('exports', id, ['value']);
    cache.add('barrelManifests', id, { kind: 'ineligible', reason: 'empty' });
    cache.add('entrypoints', id, evaluatedEntrypoint(id));
  });
  return cache;
};

const presence = (cache: TransformCacheCollection) =>
  Object.fromEntries(
    CACHE_NAMES.map((cacheName) => [
      cacheName,
      Object.fromEntries(ALL_IDS.map((id) => [id, cache.has(cacheName, id)])),
    ])
  );

const onlyOtherFileLeft = Object.fromEntries(
  CACHE_NAMES.map((cacheName) => [
    cacheName,
    {
      [FILE]: false,
      [QUERY_VARIANT]: false,
      [HASH_VARIANT]: false,
      [OTHER_FILE]: true,
    },
  ])
);

describe('TransformCacheCollection.invalidateForFile', () => {
  const salts: [title: string, salt: string | null][] = [
    ['without a key salt', null],
    ['with a key salt', 'salt'],
  ];

  salts.forEach(([title, salt]) =>
    describe(title, () => {
      it('evicts the ?query and #hash variants of the file from every cache', () => {
        const cache = createFilledCache(salt);

        cache.invalidateForFile(FILE);

        expect(presence(cache)).toEqual(onlyOtherFileLeft);
        // Each id still has its own cursor.
        expect([
          cache.consumeInvalidation(QUERY_VARIANT),
          cache.consumeInvalidation(QUERY_VARIANT),
          cache.consumeInvalidation(FILE),
          cache.consumeInvalidation(FILE),
          cache.consumeInvalidation(OTHER_FILE),
        ]).toEqual([true, false, true, false, false]);
      });

      it('evicts the ?query and #hash variants of the file when invalidated through a variant', () => {
        const cache = createFilledCache(salt);

        cache.invalidateForFile(QUERY_VARIANT);

        expect(presence(cache)).toEqual(onlyOtherFileLeft);
      });
    })
  );
});
