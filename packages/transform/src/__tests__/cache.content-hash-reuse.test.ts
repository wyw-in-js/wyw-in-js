import { TransformCacheCollection } from '../cache';
import * as contentHash from '../utils/contentHash';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

type MockEntrypoint = {
  dependencies: Map<string, { resolved: string }>;
  generation: number;
  name: string;
  originalCode: string;
};

describe('TransformCacheCollection: source hash reuse', () => {
  const rootName = 'root.js';
  const leafName = 'leaf.js';
  const rootCode = 'export { token } from "./leaf.js";';
  const initialLeafCode = 'export const token = "red";';

  let cache: TransformCacheCollection<MockEntrypoint>;
  let fileSystem: MemoryFileSystem;
  let hashContent: jest.SpyInstance;

  beforeEach(() => {
    hashContent = jest.spyOn(contentHash, 'hashContent');
    fileSystem = new MemoryFileSystem({
      [leafName]: initialLeafCode,
      [rootName]: rootCode,
    });

    cache = new TransformCacheCollection<MockEntrypoint>({ fileSystem });
    cache.add('entrypoints', leafName, {
      dependencies: new Map(),
      generation: 1,
      name: leafName,
      originalCode: initialLeafCode,
    });
    cache.add('entrypoints', rootName, {
      dependencies: new Map([['./leaf.js', { resolved: leafName }]]),
      generation: 1,
      name: rootName,
      originalCode: rootCode,
    });
    // Both channels have accepted this revision before the measured probe.
    cache.invalidateIfChanged(rootName, rootCode, undefined, 'loaded');
    hashContent.mockClear();
  });

  afterEach(() => {
    hashContent.mockRestore();
  });

  it.each(['fs', 'loaded'] as const)(
    'hashes an unchanged %s source once while preserving its graph',
    (source) => {
      expect(
        cache.invalidateIfChangedWithDetails(rootName, rootCode, source)
      ).toEqual({ changed: false, unknownDependencyGraphs: new Set() });

      expect(hashContent).toHaveBeenCalledTimes(1);
      expect(hashContent).toHaveBeenCalledWith(rootCode);
      expect(cache.get('entrypoints', rootName)).toBeDefined();
      expect(cache.get('entrypoints', leafName)).toBeDefined();
    }
  );

  it('hashes changed dependency bytes separately and invalidates its consumer', () => {
    const leafCode = 'export const token = "blue";';
    fileSystem.write(leafName, leafCode);

    expect(
      cache.invalidateIfChangedWithDetails(rootName, rootCode, 'fs')
    ).toEqual({ changed: true, unknownDependencyGraphs: new Set() });

    expect(hashContent).toHaveBeenCalledTimes(2);
    expect(hashContent).toHaveBeenCalledWith(rootCode);
    expect(hashContent).toHaveBeenCalledWith(leafCode);
    expect(cache.get('entrypoints', rootName)).toBeUndefined();
    expect(cache.get('entrypoints', leafName)).toBeUndefined();
  });
});
