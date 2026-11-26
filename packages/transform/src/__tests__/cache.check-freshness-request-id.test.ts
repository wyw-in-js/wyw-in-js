import fs from 'fs';
import os from 'os';
import path from 'path';

import { TransformCacheCollection } from '../cache';

// checkFreshness answers for a request id, which may carry a `?query` or a
// loader prefix, while it reads the file on disk under its plain path. The
// tests run on a real temporary directory and pass the disk path as the second
// argument, the way the callers in the package do.
describe('TransformCacheCollection.checkFreshness of a request id', () => {
  let root: string;
  let file: string;
  let cache: TransformCacheCollection;

  const writeLater = (content: string, secondsAhead: number) => {
    fs.writeFileSync(file, content);
    const later = new Date(Date.now() + secondsAhead * 1000);
    fs.utimesSync(file, later, later);
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'wyw-check-freshness-'));
    file = path.join(root, 'dep.ts');
    fs.writeFileSync(file, "export const color = 'blue';\n");
    cache = new TransformCacheCollection();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('an id with a ?query', () => {
    let id: string;

    beforeEach(() => {
      id = `${file}?raw`;
      cache.add('exports', id, ['color']);
    });

    it('does not report an untouched file as a change', () => {
      expect([
        cache.checkFreshness(id, file),
        cache.checkFreshness(id, file),
      ]).toEqual([false, false]);
      expect(cache.get('exports', id)).toEqual(['color']);
    });

    it('reports an edit of the file and drops the entry of the id', () => {
      expect(cache.checkFreshness(id, file)).toBe(false);

      writeLater("export const color = 'red';\n", 5);

      expect(cache.checkFreshness(id, file)).toBe(true);
      expect(cache.has('exports', id)).toBe(false);
    });

    it('reports a removed file as a change', () => {
      expect(cache.checkFreshness(id, file)).toBe(false);

      fs.rmSync(file);

      expect(cache.checkFreshness(id, file)).toBe(true);
    });
  });

  it('reads the disk path given by the caller for an id that is not a path', () => {
    const id = `virtual-prefix!${file}`;

    expect([
      cache.checkFreshness(id, file),
      cache.checkFreshness(id, file),
      cache.checkFreshness(id, file),
    ]).toEqual([false, false, false]);
  });
});
