import { TransformCacheCollection } from '../cache';
import type { IEntrypointDependency } from '../transform/Entrypoint.types';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

type MockEntrypoint = {
  dependencies: Map<string, Pick<IEntrypointDependency, 'resolved'>>;
  generation: number;
  hasTransformResult?: boolean;
  initialCode?: string;
  isProcessing?: boolean;
  invalidateOnDependencyChange?: Set<string>;
  invalidationDependencies?: Map<
    string,
    Pick<IEntrypointDependency, 'resolved'>
  >;
  name: string;
  transformed?: boolean;
};

// An evicted processing entrypoint has no trustworthy mutable dependency map.
// Until a complete graph is restored, cache checks must remain conservative:
// treating the file's own hash as sufficient can hide a changed transitive
// dependency. A completed Entrypoint lifecycle can publish a safe snapshot.
describe('TransformCacheCollection: unknown dependency graph', () => {
  const depName = 'dep.js';
  const depContent = 'export { token } from "./leaf.js";';
  const leafName = 'leaf.js';
  const leafContent = 'export const token = "red";';
  const parentName = 'parent.js';
  const parentContent = 'import { token } from "./dep.js"; console.log(token);';
  const changedLeaf = 'export const token = "blue";';

  let cache: TransformCacheCollection<MockEntrypoint>;
  let fileSystem: MemoryFileSystem;
  let parentDependencies: MockEntrypoint['dependencies'];

  const reArmParent = (generation: number) => {
    cache.add('entrypoints', parentName, {
      name: parentName,
      initialCode: parentContent,
      dependencies: parentDependencies,
      invalidationDependencies: new Map(),
      generation,
    });
  };

  const publishCompleteGraph = (
    filename: string,
    initialCode: string,
    dependencies: MockEntrypoint['dependencies'],
    generation = 1
  ) => {
    cache.add('entrypoints', filename, {
      name: filename,
      initialCode,
      dependencies,
      invalidationDependencies: new Map(),
      generation,
    });
    cache.delete('entrypoints', filename);
  };

  const restoreDepGraph = () => {
    publishCompleteGraph(
      depName,
      depContent,
      new Map([['./leaf.js', { resolved: leafName }]])
    );
  };

  beforeEach(() => {
    // Without a stat fingerprint, a forced check has to read the bytes.
    fileSystem = new MemoryFileSystem(
      { [depName]: depContent, [leafName]: leafContent },
      { mtimeOnlyStats: true }
    );

    cache = new TransformCacheCollection<MockEntrypoint>({ fileSystem });
    parentDependencies = new Map([['./dep.js', { resolved: depName }]]);
    reArmParent(1);

    cache.invalidateIfChanged(leafName, leafContent, undefined, 'fs');
    // A completed leaf entrypoint publishes an explicitly empty graph. A
    // content hash alone cannot prove that an evicted module has no imports.
    publishCompleteGraph(leafName, leafContent, new Map());
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 1,
      isProcessing: true,
    });
    cache.invalidateIfChanged(depName, depContent, undefined, 'fs');
    cache.delete('entrypoints', depName);
  });

  it('stays conservative until a complete graph is restored', () => {
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);

    reArmParent(2);
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);

    restoreDepGraph();
    reArmParent(3);
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);
  });

  it('does not publish an unfinished graph before processing starts', () => {
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 2,
      transformed: false,
    });
    cache.delete('entrypoints', depName);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
  });

  it.each(['exports', 'barrelManifests'] as const)(
    'does not mistake auxiliary %s dependencies for a complete graph',
    (cacheName) => {
      cache.setCacheDependencies(cacheName, depName, [leafName]);

      expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
    }
  );

  it('detects a changed transitive leaf after graph repair', () => {
    restoreDepGraph();
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);

    fileSystem.write(leafName, changedLeaf);
    fileSystem.clearLog();
    reArmParent(2);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
    expect(fileSystem.reads).toContain(leafName);
  });

  it('retains forced content checks in a complete dependency snapshot', () => {
    cache.add('entrypoints', leafName, {
      name: leafName,
      initialCode: leafContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 2,
    });
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map([
        ['./leaf.js', { resolved: leafName }],
      ]),
      invalidateOnDependencyChange: new Set([leafName]),
      generation: 2,
    });
    cache.delete('entrypoints', depName);

    // Keep the mtime unchanged: the retained marker must force a content hash
    // check for dependencies whose bytes affect generated output.
    fileSystem.write(leafName, changedLeaf, { mtimeNs: 'preserve' });
    fileSystem.clearLog();

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
    expect(fileSystem.reads).toContain(leafName);
  });

  it('does not reuse a normal memo result for a forced content check', () => {
    const ordinaryName = 'ordinary.js';
    const ordinaryContent = 'export { token } from "./leaf.js";';
    const forcedName = 'forced.js';
    const forcedContent = 'export { token } from "./leaf.js";';

    fileSystem.write(ordinaryName, ordinaryContent);
    fileSystem.write(forcedName, forcedContent);

    cache = new TransformCacheCollection<MockEntrypoint>({ fileSystem });
    cache.invalidateIfChanged(leafName, leafContent, undefined, 'fs');
    cache.add('entrypoints', leafName, {
      name: leafName,
      initialCode: leafContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 1,
    });

    cache.invalidateIfChanged(ordinaryName, ordinaryContent, undefined, 'fs');
    cache.add('entrypoints', ordinaryName, {
      name: ordinaryName,
      initialCode: ordinaryContent,
      dependencies: new Map([['./leaf.js', { resolved: leafName }]]),
      invalidationDependencies: new Map(),
      generation: 1,
    });

    cache.invalidateIfChanged(forcedName, forcedContent, undefined, 'fs');
    cache.add('entrypoints', forcedName, {
      name: forcedName,
      initialCode: forcedContent,
      dependencies: new Map(),
      invalidationDependencies: new Map([
        ['./leaf.js', { resolved: leafName }],
      ]),
      invalidateOnDependencyChange: new Set([leafName]),
      generation: 1,
    });

    cache.add('entrypoints', parentName, {
      name: parentName,
      initialCode: parentContent,
      dependencies: new Map([
        ['./ordinary.js', { resolved: ordinaryName }],
        ['./forced.js', { resolved: forcedName }],
      ]),
      invalidationDependencies: new Map(),
      generation: 1,
    });

    // Both paths reach the same live leaf at the same mtime. The ordinary path
    // memoizes "unchanged" first; the forced path must still hash the bytes.
    fileSystem.write(leafName, changedLeaf, { mtimeNs: 'preserve' });
    fileSystem.clearLog();

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
    expect(fileSystem.reads).toContain(leafName);
  });

  it('uses the last complete graph while a replacement is still processing', () => {
    restoreDepGraph();
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 2,
      isProcessing: true,
    });

    fileSystem.write(leafName, changedLeaf);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
  });

  it('uses the last complete graph before a replacement starts processing', () => {
    restoreDepGraph();
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 2,
      transformed: false,
    });

    fileSystem.write(leafName, changedLeaf);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
  });

  it('keeps the last complete graph when a replacement is evicted mid-processing', () => {
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map([['./leaf.js', { resolved: leafName }]]),
      invalidationDependencies: new Map(),
      generation: 2,
    });
    cache.delete('entrypoints', depName);

    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 3,
      isProcessing: true,
    });
    cache.delete('entrypoints', depName);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);

    fileSystem.write(leafName, changedLeaf);
    reArmParent(4);
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
  });

  it('snapshots a complete graph before a direct replacement', () => {
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map([['./leaf.js', { resolved: leafName }]]),
      invalidationDependencies: new Map(),
      generation: 2,
    });

    // Deferred supersede replaces the cache entry directly, without delete().
    cache.add('entrypoints', depName, {
      name: depName,
      initialCode: depContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 3,
      hasTransformResult: false,
    });
    cache.delete('entrypoints', depName);

    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(false);

    fileSystem.write(leafName, changedLeaf);
    reArmParent(4);
    expect(cache.invalidateIfChanged(parentName, parentContent)).toBe(true);
  });

  it('opens a cold replacement epoch and rejects the retired epoch', () => {
    const oldEpoch = cache.getCurrentEpoch();
    const recoveryToken = cache.createGraphTraversalToken(oldEpoch);
    const transition = cache.startUnknownGraphRecovery(
      parentName,
      new Set([depName]),
      parentContent,
      recoveryToken
    );
    transition.complete();

    expect(
      cache.invalidateIfChangedWithDetails(
        parentName,
        parentContent,
        'loaded',
        undefined,
        cache.getCurrentEpoch()
      ).unknownDependencyGraphs
    ).toEqual(new Set());
    expect(() =>
      cache.invalidateIfChangedWithDetails(
        parentName,
        parentContent,
        'loaded',
        undefined,
        oldEpoch
      )
    ).toThrow(transition.abortError);
  });

  it('rejects an epoch traversal token from another cache', () => {
    const otherCache = new TransformCacheCollection<MockEntrypoint>({
      fileSystem,
    });
    const foreignToken = otherCache.createGraphTraversalToken(
      otherCache.getCurrentEpoch()
    );

    expect(() =>
      cache.invalidateIfChangedWithDetails(
        parentName,
        parentContent,
        'loaded',
        foreignToken
      )
    ).toThrow(/wrong owner/);
  });

  it('rejects stale freshness checks before they mutate replacement state', () => {
    const oldEpoch = cache.getCurrentEpoch();
    const transition = cache.startUnknownGraphRecovery(
      parentName,
      new Set([depName]),
      parentContent,
      cache.createGraphTraversalToken(oldEpoch)
    );
    transition.complete();

    const replacement = {
      name: parentName,
      initialCode: parentContent,
      dependencies: new Map(),
      invalidationDependencies: new Map(),
      generation: 2,
      hasTransformResult: true,
    };
    cache.add('entrypoints', parentName, replacement);

    expect(() =>
      cache.invalidateIfChangedWithDetails(
        parentName,
        'export const changed = true;',
        'loaded',
        undefined,
        oldEpoch
      )
    ).toThrow(transition.abortError);
    expect(cache.get('entrypoints', parentName)).toBe(replacement);
  });
});
