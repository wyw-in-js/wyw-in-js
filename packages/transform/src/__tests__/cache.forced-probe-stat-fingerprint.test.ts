import { TransformCacheCollection } from '../cache';
import type { IEntrypointDependency } from '../transform/Entrypoint.types';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

type MockEntrypoint = {
  dependencies: Map<string, Pick<IEntrypointDependency, 'resolved'>>;
  generation: number;
  initialCode?: string;
  invalidateOnDependencyChange?: Set<string>;
  invalidationDependencies?: Map<
    string,
    Pick<IEntrypointDependency, 'resolved'>
  >;
  name: string;
};

const depName = 'dep.js';
const parentName = 'parent.js';
const parentContent =
  'import { token } from "./dep.js"; export const a = token;';

// An output-affecting dependency is probed by content on every consumer
// check even when its mtime did not move. Many consumers share a few such
// modules, so each of them re-read and re-hashed the same unchanged bytes.
// A complete stat fingerprint (mtime, ctime, size, inode) proves the bytes
// unchanged without reading them; a write cannot preserve ctime.
describe('TransformCacheCollection: forced content probe', () => {
  const depContent = 'export const token = "red";';
  const mtimeNs = 123_000_000n;

  let cache: TransformCacheCollection<MockEntrypoint>;
  let fileSystem: MemoryFileSystem;

  beforeEach(() => {
    fileSystem = new MemoryFileSystem();
    fileSystem.write(depName, depContent, { ctimeNs: 500_000_000n, mtimeNs });

    cache = new TransformCacheCollection<MockEntrypoint>({ fileSystem });
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      generation: 1,
    });
    cache.add('entrypoints', parentName, {
      name: parentName,
      initialCode: parentContent,
      dependencies: new Map([['./dep.js', { resolved: depName }]]),
      invalidateOnDependencyChange: new Set([depName]),
      generation: 1,
    });
    expect(cache.checkFreshness(depName, depName)).toBe(false);
    fileSystem.clearLog();
  });

  it('does not read a dependency whose stat fingerprint is unchanged', () => {
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);

    expect(fileSystem.reads).toEqual([]);
  });

  it('reads a dependency whose ctime moved although its mtime did not', () => {
    fileSystem.write(depName, 'export const token = "blue";', {
      ctimeNs: 501_000_000n,
      mtimeNs: 'preserve',
    });

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);

    expect(fileSystem.reads).toContain(depName);
    expect(cache.get('entrypoints', parentName)).toBeUndefined();
  });

  it('reads a dependency whose stat is incomplete', () => {
    fileSystem.overrideStat(depName, { mtimeMs: 123 });
    expect(cache.checkFreshness(depName, depName)).toBe(false);
    fileSystem.clearLog();

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);

    expect(fileSystem.reads).toContain(depName);
  });

  it.each(['direct', 'dependency'])(
    'detects a same-size edit with unchanged mtime during a normal %s probe',
    (probe) => {
      cache
        .get('entrypoints', parentName)!
        .invalidateOnDependencyChange!.clear();
      fileSystem.write(depName, 'export const token = "tan";', {
        ctimeNs: 501_000_000n,
        mtimeNs: 'preserve',
      });

      const changed =
        probe === 'direct'
          ? cache.checkFreshness(depName, depName)
          : cache.invalidateIfChanged(parentName, parentContent);

      expect(changed).toBe(true);
      expect(cache.get('entrypoints', depName)).toBeUndefined();
      expect(fileSystem.reads).toContain(depName);
    }
  );

  it.each(['direct', 'dependency', 'forced dependency'])(
    'detects sub-millisecond writes with unchanged millisecond stats during a %s probe',
    (probe) => {
      fileSystem.write(depName, depContent, { ctimeNs: 500_000_001n, mtimeNs });
      expect(cache.checkFreshness(depName, depName)).toBe(false);
      fileSystem.clearLog();
      if (probe !== 'forced dependency') {
        cache
          .get('entrypoints', parentName)!
          .invalidateOnDependencyChange!.clear();
      }
      fileSystem.write(depName, 'export const token = "tan";', {
        ctimeNs: 500_000_002n,
        mtimeNs,
      });

      const changed =
        probe === 'direct'
          ? cache.checkFreshness(depName, depName)
          : cache.invalidateIfChanged(parentName, parentContent);

      expect(changed).toBe(true);
      expect(cache.get('entrypoints', depName)).toBeUndefined();
      expect(fileSystem.reads).toContain(depName);
    }
  );
});
