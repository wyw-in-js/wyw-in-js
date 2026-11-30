import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TransformCacheCollection } from '../cache';
import { toCacheKey, toDiskPath, toRequestId } from '../cache/cacheKey';

describe('the keys of the transform cache', () => {
  it('reads the file of a request id without its query and hash', () => {
    expect(toDiskPath('/project/token.ts?raw')).toBe('/project/token.ts');
    expect(toDiskPath('/project/token.ts#hash')).toBe('/project/token.ts');
    expect(toDiskPath('/project/token.ts?inline#hash')).toBe(
      '/project/token.ts'
    );
    expect(toDiskPath('/project/token.ts')).toBe('/project/token.ts');
  });

  it('reads the path that a caller gives instead', () => {
    expect(
      toDiskPath('virtual-prefix!/project/token.ts?raw', '/project/token.ts')
    ).toBe('/project/token.ts');
  });

  it('keeps a request id as it is', () => {
    expect(toRequestId('/project/token.ts?raw#hash')).toBe(
      '/project/token.ts?raw#hash'
    );
  });

  it('adds the key salt to a cache key', () => {
    expect(toCacheKey('/project/token.ts?raw', 'client')).toBe(
      '/project/token.ts?raw::client'
    );
    expect(toCacheKey('/project/token.ts?raw', null)).toBe(
      '/project/token.ts?raw'
    );
  });
});

// The same answers as with the disk path passed by the caller
// (cache.check-freshness-request-id.test.ts): the cache finds the path itself.
describe('TransformCacheCollection.checkFreshness without a disk path', () => {
  let root: string;
  let file: string;
  let id: string;
  let cache: TransformCacheCollection;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'wyw-cache-key-'));
    file = path.join(root, 'dep.ts');
    fs.writeFileSync(file, "export const color = 'blue';\n");
    id = `${file}?raw`;
    cache = new TransformCacheCollection();
    cache.add('exports', id, ['color']);
  });

  afterEach(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  it('does not report an untouched file as a change', () => {
    expect([cache.checkFreshness(id), cache.checkFreshness(id)]).toEqual([
      false,
      false,
    ]);
    expect(cache.get('exports', id)).toEqual(['color']);
  });

  it('reports an edit of the file and drops the entry of the id', () => {
    expect(cache.checkFreshness(id)).toBe(false);

    fs.writeFileSync(file, "export const color = 'red';\n");
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);

    expect(cache.checkFreshness(id)).toBe(true);
    expect(cache.has('exports', id)).toBe(false);
  });

  it('reports a removed file as a change', () => {
    expect(cache.checkFreshness(id)).toBe(false);

    fs.rmSync(file);

    expect(cache.checkFreshness(id)).toBe(true);
  });
});
