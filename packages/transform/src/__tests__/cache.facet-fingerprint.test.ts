import { TransformCacheCollection } from '../cache';
import type { BarrelManifestCacheEntry } from '../transform/barrelManifest.types';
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
  originalCode?: string;
};

const FILE = 'file.js';
const PARENT = 'parent.js';
const PARENT_CODE = 'import { value } from "./file.js"; css`${value}`;';

const v1 = 'export const value = 1;';
const v2 = 'export const value = 2;';
const L1 = 'export const value = "loader 1";';
const L2 = 'export const value = "loader 2";';

const manifest: BarrelManifestCacheEntry = {
  complete: true,
  exports: {},
  kind: 'barrel',
};

// A value of a file is published some time after the file was read. Whatever
// happened to the file in between is found by a check of the file, so the
// publication must not record it as already known.
describe('TransformCacheCollection: a publication does not hide an edit', () => {
  let cache: TransformCacheCollection<MockEntrypoint>;
  let fileSystem: MemoryFileSystem;

  const createCache = (files: Record<string, string>) => {
    fileSystem = new MemoryFileSystem(files);
    cache = new TransformCacheCollection<MockEntrypoint>({ fileSystem });
  };

  const addEntrypoint = (source: Partial<MockEntrypoint>) => {
    cache.add('entrypoints', FILE, {
      name: FILE,
      initialCode: undefined,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 1,
      ...source,
    });
  };

  const addText = (originalCode: string) => addEntrypoint({ originalCode });
  const addCopy = () => addEntrypoint({});
  const addLoaded = () => addEntrypoint({ initialCode: 'loaded' });

  const addParent = () => {
    cache.add('entrypoints', PARENT, {
      name: PARENT,
      initialCode: PARENT_CODE,
      dependencies: new Map(),
      invalidationDependencies: new Map([['./file.js', { resolved: FILE }]]),
      invalidateOnDependencyChange: new Set([FILE]),
      generation: 1,
    });
  };

  const isParentStale = () =>
    cache.invalidateIfChangedWithDetails(PARENT, PARENT_CODE, 'loaded').changed;

  const observeDisk = () =>
    cache.invalidateIfChanged(FILE, v1, undefined, 'fs');

  const observeLoaded = (code: string) =>
    cache.invalidateIfChanged(FILE, code, undefined, 'loaded');

  const writeKeepingTimes = (content: string) =>
    fileSystem.write(FILE, content, {
      ctimeNs: 'preserve',
      mtimeNs: 'preserve',
    });

  beforeEach(() => {
    createCache({ [FILE]: v1 });
  });

  describe.each(['exports', 'barrelManifests'] as const)('%s', (kind) => {
    const add = () => {
      if (kind === 'exports') cache.add(kind, FILE, ['value']);
      else cache.add(kind, FILE, manifest);
    };

    it('keeps an unseen edit visible after a facet write', () => {
      observeDisk();
      fileSystem.write(FILE, v2);
      add();

      expect(cache.checkFreshness(FILE)).toBe(true);
      expect(cache.get(kind, FILE)).toBeUndefined();
      expect(cache.checkFreshness(FILE)).toBe(false);
    });

    it('reads nothing for a file it knows', () => {
      observeDisk();
      fileSystem.clearLog();
      add();

      expect(fileSystem.reads).toEqual([]);
      expect(fileSystem.stats).toEqual([]);
    });

    it('records the disk of a file it does not know', () => {
      add();
      expect(cache.checkFreshness(FILE)).toBe(false);

      fileSystem.write(FILE, v2);
      expect(cache.checkFreshness(FILE)).toBe(true);
    });

    it('keeps the disk baseline of loader output', () => {
      addLoaded();
      writeKeepingTimes(v2);
      add();

      expect(cache.checkFreshness(FILE)).toBe(true);
    });

    it('sees a missing file appear after two facet writes', () => {
      createCache({});
      add();
      fileSystem.write(FILE, v1);
      add();

      expect(cache.checkFreshness(FILE)).toBe(true);
    });

    it('leaves a virtual module of a loader alone', () => {
      createCache({});
      addLoaded();
      add();
      add();

      expect(observeLoaded('loaded')).toBe(false);
    });

    it('sees a known file removed before a facet write', () => {
      observeDisk();
      fileSystem.remove(FILE);
      add();

      expect(cache.checkFreshness(FILE)).toBe(true);
    });

    it('takes disk bytes that a loader delivered first as news after a facet write', () => {
      observeDisk();
      observeLoaded(L1);
      observeLoaded(L2);
      add();
      fileSystem.write(FILE, L2);

      expect(cache.checkFreshness(FILE)).toBe(true);
    });

    it('keeps waiting for the loader after a facet write', () => {
      observeDisk();
      observeLoaded(L1);
      fileSystem.write(FILE, v2);
      expect(cache.checkFreshness(FILE)).toBe(true);
      add();

      expect(observeLoaded(v2)).toBe(false);
    });

    it('reports no change after an edit that was undone before the check', () => {
      observeDisk();
      fileSystem.write(FILE, v2);
      add();
      fileSystem.write(FILE, v1);

      expect(cache.checkFreshness(FILE)).toBe(false);
    });

    it('makes importers of an edited file stale after an outside write', () => {
      observeDisk();
      addParent();
      fileSystem.write(FILE, v2);
      add();

      expect(isParentStale()).toBe(true);
    });
  });

  describe('entrypoints read from disk', () => {
    it('keeps an edit visible when a module is published again with the text of its first read', () => {
      addText(v1);
      fileSystem.write(FILE, v2);
      addText(v1);

      expect(cache.checkFreshness(FILE)).toBe(true);
      expect(cache.checkFreshness(FILE)).toBe(false);
    });

    it('records the stat of a new text', () => {
      addText(v1);
      fileSystem.write(FILE, v2);
      addText(v2);
      fileSystem.clearLog();

      expect(cache.checkFreshness(FILE)).toBe(false);
      expect(fileSystem.reads).toEqual([]);
    });

    it('keeps an edit visible when an evaluated copy is published', () => {
      addText(v1);
      fileSystem.write(FILE, v2);
      addCopy();

      expect(cache.checkFreshness(FILE)).toBe(true);
      expect(cache.get('entrypoints', FILE)).toBeUndefined();
      expect(cache.checkFreshness(FILE)).toBe(false);
    });

    describe.each([
      ['an evaluated copy', addCopy],
      ['the known text', () => addText(v1)],
    ])('%s', (_form, addSecond) => {
      it('reads nothing for an entrypoint of a file it knows', () => {
        addText(v1);
        fileSystem.clearLog();
        addSecond();

        expect(fileSystem.reads).toEqual([]);
        expect(fileSystem.stats).toEqual([]);
      });

      it('records the disk for an entrypoint of a file it does not know', () => {
        addSecond();
        expect(cache.checkFreshness(FILE)).toBe(false);

        fileSystem.write(FILE, v2);
        expect(cache.checkFreshness(FILE)).toBe(true);
      });

      it('keeps the disk baseline of loader output after an entrypoint read from disk', () => {
        addLoaded();
        writeKeepingTimes(v2);
        addSecond();

        expect(cache.checkFreshness(FILE)).toBe(true);
      });

      it('lets the first check read a file that has no stat', () => {
        addLoaded();
        addSecond();

        fileSystem.clearLog();
        expect(cache.checkFreshness(FILE)).toBe(false);
        expect(fileSystem.reads).toEqual([FILE]);

        fileSystem.clearLog();
        expect(cache.checkFreshness(FILE)).toBe(false);
        expect(fileSystem.reads).toEqual([]);
      });

      it('reports no change after an edit that was undone before the check of an entrypoint', () => {
        addText(v1);
        fileSystem.write(FILE, v2);
        addSecond();
        fileSystem.write(FILE, v1);

        expect(cache.checkFreshness(FILE)).toBe(false);
      });

      it('makes importers stale after an entrypoint of an edited file was published again', () => {
        addText(v1);
        addParent();
        fileSystem.write(FILE, v2);
        addSecond();

        expect(isParentStale()).toBe(true);
      });
    });

    it.each([
      ['an evaluated copy', addCopy],
      ['the known text', () => addText(v1)],
    ])(
      'takes disk bytes that a loader delivered first as news after %s',
      (_form, addKnown) => {
        observeDisk();
        observeLoaded(L1);
        observeLoaded(L2);
        addKnown();
        fileSystem.write(FILE, L2);

        expect(cache.checkFreshness(FILE)).toBe(true);
      }
    );

    it.each([
      ['an evaluated copy', addCopy],
      ['the known text', () => addText(v2)],
    ])('keeps waiting for the loader after %s', (_form, addKnown) => {
      observeDisk();
      observeLoaded(L1);
      fileSystem.write(FILE, v2);
      expect(cache.checkFreshness(FILE)).toBe(true);
      addKnown();

      expect(observeLoaded(v2)).toBe(false);
    });
  });
});
