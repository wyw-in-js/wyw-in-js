import { toCacheKey, toDiskPath, toRequestId } from '../cache/cacheKey';
import {
  createDependencySnapshot,
  type IBaseCachedEntrypoint,
} from '../cache/cacheTypes';
import { defineFileScopedStore } from '../cache/fileScopedStore';
import { LoadedSources } from '../cache/loadedSource';
import {
  type EdgeKind,
  type GraphFacets,
  ModuleGraph,
} from '../cache/moduleGraph';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

const X = '/p/x.ts';
const X_INLINE = '/p/x.ts?inline';
const X_HASH = '/p/x.ts#b';
const X_TSX = '/p/x.tsx';
const A = '/p/a.ts';
const B = '/p/b.ts';
const C = '/p/c.ts';

type Salt = string | null;

const createGraph = () => {
  const facets: GraphFacets<IBaseCachedEntrypoint> = {
    barrelManifests: new Map(),
    entrypoints: new Map(),
    exports: new Map(),
  };
  const fileSystem = new MemoryFileSystem(
    Object.fromEntries(
      [X, X_TSX, A, B, C].map((path) => [path, `// ${path}\n`])
    )
  );
  const loadedSources = new LoadedSources();
  const publishedEntrypoints = new Set<string>();
  const graph = new ModuleGraph({
    cacheKey: (id) => toCacheKey(id, null),
    canTraverseUnknownGraph: () => false,
    facets: () => facets,
    fileSystem: () => fileSystem,
    invalidateCache: (kind, id) => {
      facets[kind].delete(toCacheKey(id, null));
    },
    loadedSources: () => loadedSources,
    publishedEntrypoints: () => publishedEntrypoints,
    recordTraversal: () => {},
  });

  const recordExports = (
    id: string,
    edges: Record<string, EdgeKind> = {},
    salt: Salt = null
  ) => {
    const key = toCacheKey(id, salt);
    facets.exports.set(key, [`exports of ${id}`]);
    graph.recordFacet(
      key,
      'exports',
      new Map(
        Object.entries(edges).map(([edge, kind]) => [toRequestId(edge), kind])
      ),
      graph.generation()
    );
  };

  const isCurrent = (id: string, salt: Salt = null) =>
    graph.facet({ id: toRequestId(id), salt }, 'exports') !== undefined;

  const change = (path: string) =>
    graph.fileChanged(toDiskPath(path), 'content');

  const checkSource = (
    id: string,
    content: string,
    source: 'fs' | 'loaded' = 'fs'
  ) =>
    graph.checkSource(toRequestId(id), content, source, {
      unknownDependencyGraphs: new Set(),
    });

  return {
    change,
    checkSource,
    facets,
    fileSystem,
    graph,
    isCurrent,
    recordExports,
  };
};

describe('ModuleGraph', () => {
  it('makes a facet stale when its file or a file of its output edges changes, and current when it is recorded again', () => {
    const { change, graph, isCurrent, recordExports } = createGraph();
    recordExports(X);
    recordExports(A, { [X]: 'output' });
    recordExports(B, { [A]: 'output' });

    expect([isCurrent(X), isCurrent(A), isCurrent(B)]).toEqual([
      true,
      true,
      true,
    ]);

    expect(change(X)).toBe(1);
    expect(graph.changedAt(toDiskPath(X))).toBe(1);
    expect([isCurrent(X), isCurrent(A), isCurrent(B)]).toEqual([
      false,
      false,
      false,
    ]);

    recordExports(X);
    recordExports(A, { [X]: 'output' });
    recordExports(B, { [A]: 'output' });
    expect([isCurrent(X), isCurrent(A), isCurrent(B)]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('keeps one generation per file, so a change also makes the facets of its ?query and #hash variants stale', () => {
    const { change, isCurrent, recordExports } = createGraph();
    [X, X_INLINE, X_HASH, X_TSX].forEach((id) => recordExports(id));

    change(X);

    expect(
      [X, X_INLINE, X_HASH, X_TSX].map((id) => [id, isCurrent(id)])
    ).toEqual([
      [X, false],
      [X_INLINE, false],
      [X_HASH, false],
      [X_TSX, true],
    ]);
  });

  it('carries over an invalidation edge only the changes of that one file', () => {
    const { change, isCurrent, recordExports } = createGraph();
    recordExports(A, { [B]: 'invalidation' });
    recordExports(B, { [C]: 'output' });

    change(C);
    expect([isCurrent(A), isCurrent(B)]).toEqual([true, false]);

    change(B);
    expect(isCurrent(A)).toBe(false);
  });

  it('reads the edges of an entrypoint from its imports and from what it only read', () => {
    const { change, facets, graph } = createGraph();
    const entrypoint: IBaseCachedEntrypoint = {
      dependencies: new Map([['./a', { resolved: A }]]),
      invalidationDependencies: new Map([['./b', { resolved: B }]]),
    };
    facets.entrypoints.set(toCacheKey(X, null), entrypoint);
    graph.recordPublication(toCacheKey(X, null), entrypoint);
    const current = () =>
      graph.facet({ id: toRequestId(X), salt: null }, 'entrypoints') ===
      entrypoint;
    facets.exports.set(toCacheKey(B, null), ['b']);
    graph.recordFacet(
      toCacheKey(B, null),
      'exports',
      new Map([[toRequestId(C), 'output']]),
      graph.generation()
    );

    expect(current()).toBe(true);
    change(C);
    expect(current()).toBe(true);
    change(A);
    expect(current()).toBe(false);
  });

  describe('follows the kept edges of an entrypoint through an output edge', () => {
    const replacements: [
      title: string,
      replacement: IBaseCachedEntrypoint | undefined,
      expected: boolean,
    ][] = [
      ['evicted', undefined, false],
      [
        'replaced by an unfinished one',
        { dependencies: new Map(), isProcessing: true },
        false,
      ],
      ['replaced by a finished one', { dependencies: new Map() }, true],
    ];

    replacements.forEach(([title, replacement, expected]) => {
      it(`when it was ${title}`, () => {
        const { change, facets, graph, isCurrent, recordExports } =
          createGraph();
        const key = toCacheKey(B, null);
        const published: IBaseCachedEntrypoint = {
          dependencies: new Map([['./c', { resolved: C }]]),
        };
        facets.entrypoints.set(key, published);
        graph.recordPublication(key, published);
        recordExports(A, { [B]: 'output' });

        graph.recordNodeEdges(key, createDependencySnapshot(published, 0));
        if (replacement) {
          facets.entrypoints.set(key, replacement);
          graph.recordPublication(key, replacement);
        } else {
          facets.entrypoints.delete(key);
        }
        change(C);

        expect(isCurrent(A)).toBe(expected);
      });
    });
  });

  it('marks an explicit invalidation without a new generation and returns every node of the file under the salt', () => {
    const { graph, isCurrent, recordExports } = createGraph();
    [X, X_INLINE, X_TSX].forEach((id) => recordExports(id, {}, 'salt'));
    recordExports(X_HASH, {}, 'old-salt');
    const staticFacts = graph.staticFactsOf(
      defineFileScopedStore<number>('test facts')
    );
    staticFacts.set(X_INLINE, 'fact', 1);
    staticFacts.set(X_TSX, 'fact', 2);

    const nodes = graph.fileChanged(toDiskPath(X), 'explicit', 'salt');

    expect([...nodes].sort()).toEqual([X, X_INLINE]);
    expect(graph.generation()).toBe(0);
    expect(graph.changedAt(toDiskPath(X))).toBeUndefined();
    expect(isCurrent(X, 'salt')).toBe(true);
    expect(graph.isExplicit(toRequestId(X_HASH))).toBe(true);
    expect(graph.isExplicit(toRequestId(X_TSX))).toBe(false);
    expect([
      staticFacts.get(X, 'fact'),
      staticFacts.get(X_TSX, 'fact'),
    ]).toEqual([undefined, 2]);
  });

  it('keeps an invalidation cursor per request', () => {
    const { graph } = createGraph();

    graph.markInvalidated(toRequestId('/p/x.ts?a'));

    expect(
      ['/p/x.ts?a', '/p/x.ts?a', '/p/x.ts?b', '/p/x.ts?b', X_TSX].map((id) =>
        graph.consumeInvalidation(toRequestId(id))
      )
    ).toEqual([true, false, true, false, false]);
  });

  describe('gives a cycle one answer in any order of questions', () => {
    const orders: [string, string][] = [
      [A, B],
      [B, A],
    ];

    orders.forEach((order) => {
      it(`asked ${order.join(' then ')}`, () => {
        const { change, isCurrent, recordExports } = createGraph();
        recordExports(A, { [B]: 'output' });
        recordExports(B, { [A]: 'output', [C]: 'output' });

        const before = Object.fromEntries(
          order.map((id) => [id, isCurrent(id)])
        );
        change(C);
        const after = Object.fromEntries(
          order.map((id) => [id, isCurrent(id)])
        );

        expect(before).toEqual({ [A]: true, [B]: true });
        expect(after).toEqual({ [A]: false, [B]: false });
      });
    });
  });

  describe('loader output of a file', () => {
    it('gives no new generation to the first loader revision over the disk bytes the graph saw', () => {
      const { checkSource, graph } = createGraph();
      checkSource(X, `// ${X}\n`);

      expect(checkSource(X, 'export const loaded = 1;', 'loaded')).toBe(true);
      expect(graph.changedAt(toDiskPath(X))).toBeUndefined();
    });

    it('gives a new generation to other loader output over the same disk bytes', () => {
      const { checkSource, graph } = createGraph();
      checkSource(X, `// ${X}\n`);
      checkSource(X, 'export const loaded = 1;', 'loaded');

      expect(checkSource(X, 'export const loaded = 2;', 'loaded')).toBe(true);
      expect(graph.changedAt(toDiskPath(X))).toBe(1);
    });

    it('gives no second generation to loader output that follows a disk edit the graph saw', () => {
      const { checkSource, fileSystem, graph } = createGraph();
      checkSource(X, `// ${X}\n`);
      checkSource(X, 'export const loaded = 1;', 'loaded');
      fileSystem.write(X, '// edited\n');

      expect(checkSource(X, '// edited\n')).toBe(true);
      expect(graph.changedAt(toDiskPath(X))).toBe(1);
      expect(checkSource(X, 'export const loaded = 2;', 'loaded')).toBe(true);
      expect(graph.changedAt(toDiskPath(X))).toBe(1);
    });

    it('gives a new generation to other loader output after the same output came over the edited disk', () => {
      const { checkSource, fileSystem, graph, isCurrent, recordExports } =
        createGraph();
      checkSource(X, `// ${X}\n`);
      checkSource(X, 'export const loaded = 1;', 'loaded');
      fileSystem.write(X, '// edited\n');
      checkSource(X, '// edited\n');
      checkSource(X, 'export const loaded = 1;', 'loaded');
      recordExports(A, { [X]: 'output' });
      expect(isCurrent(A)).toBe(true);

      expect(checkSource(X, 'export const loaded = 2;', 'loaded')).toBe(true);
      expect(graph.changedAt(toDiskPath(X))).toBe(2);
      expect(isCurrent(A)).toBe(false);
    });
  });

  it('records the edit of a file whose forced dependency changed in the same check', () => {
    const { checkSource, facets, fileSystem, graph, isCurrent, recordExports } =
      createGraph();
    const key = toCacheKey(X, null);
    const entrypoint: IBaseCachedEntrypoint = {
      dependencies: new Map([['./b', { resolved: B }]]),
      invalidateOnDependencyChange: new Set([B]),
    };
    checkSource(B, `// ${B}\n`);
    checkSource(X, `// ${X}\n`);
    facets.entrypoints.set(key, entrypoint);
    graph.recordPublication(key, entrypoint);
    recordExports(A, { [X]: 'invalidation' });
    fileSystem.write(B, '// b edited\n');
    fileSystem.write(X, '// x edited\n');

    expect(checkSource(X, '// x edited\n')).toBe(true);
    expect(graph.changedAt(toDiskPath(X))).toBeDefined();
    expect(facets.entrypoints.has(key)).toBe(false);
    expect(isCurrent(A)).toBe(false);
  });

  it('answers for an entrypoint value that cannot take a generation as of generation 0', () => {
    const { change, facets, graph } = createGraph();
    const key = toCacheKey(X, null);
    const node = { id: toRequestId(X), salt: null };
    const frozen: IBaseCachedEntrypoint = Object.freeze({
      dependencies: new Map([['./a', { resolved: A }]]),
    });
    facets.entrypoints.set(key, frozen);
    graph.recordPublication(key, frozen);

    expect(graph.facet(node, 'entrypoints')).toBe(frozen);
    change(A);
    expect(graph.facet(node, 'entrypoints')).toBeUndefined();
  });

  it('compares each facet of a node through its own edges with its own generation', () => {
    const { change, checkSource, facets, graph } = createGraph();
    const key = toCacheKey(X, null);
    const entrypoint: IBaseCachedEntrypoint = {
      dependencies: new Map([['./a', { resolved: A }]]),
    };
    [A, B, X].forEach((id) => checkSource(id, `// ${id}\n`));
    facets.entrypoints.set(key, entrypoint);
    graph.recordPublication(key, entrypoint);
    change(B);
    facets.exports.set(key, ['exports of x']);
    graph.recordFacet(
      key,
      'exports',
      new Map([[toRequestId(B), 'output']]),
      graph.generation()
    );
    const observe = () => {
      graph.observeNode(toRequestId(X));
      return [facets.entrypoints.has(key), facets.exports.has(key)];
    };

    expect(observe()).toEqual([true, true]);
    change(A);
    expect(observe()).toEqual([false, true]);
    change(B);
    expect(observe()).toEqual([false, false]);
  });

  it('reports a file whose exports depend on an edited file as changed, without a new generation of its own', () => {
    const { checkSource, facets, fileSystem, graph, recordExports } =
      createGraph();
    checkSource(B, `// ${B}\n`);
    recordExports(X, { [B]: 'invalidation' });
    fileSystem.write(B, '// b edited\n');
    fileSystem.write(X, `// ${X}\n`);

    expect(graph.checkFile(toRequestId(X))).toBe(true);
    expect(facets.exports.has(toCacheKey(X, null))).toBe(false);
    expect(graph.changedAt(toDiskPath(X))).toBeUndefined();
  });

  it('keeps the generation of an entrypoint value that is published again after another one', () => {
    const { change, checkSource, facets, graph } = createGraph();
    const key = toCacheKey(X, null);
    const node = { id: toRequestId(X), salt: null };
    const publish = (entrypoint: IBaseCachedEntrypoint) => {
      facets.entrypoints.set(key, entrypoint);
      graph.recordPublication(key, entrypoint);
    };
    const first: IBaseCachedEntrypoint = {
      dependencies: new Map([['./a', { resolved: A }]]),
    };
    const second: IBaseCachedEntrypoint = {
      dependencies: new Map([['./a', { resolved: A }]]),
    };
    checkSource(A, `// ${A}\n`);

    publish(first);
    change(A);
    publish(second);
    expect(graph.facet(node, 'entrypoints')).toBe(second);

    publish(first);
    expect(graph.facet(node, 'entrypoints')).toBeUndefined();
    expect(checkSource(X, `// ${X}\n`)).toBe(true);
    expect(facets.entrypoints.has(key)).toBe(false);
  });

  it('keeps a generation of its own in each graph that publishes one entrypoint value', () => {
    const first = createGraph();
    const second = createGraph();
    const key = toCacheKey(X, null);
    const node = { id: toRequestId(X), salt: null };
    const entrypoint: IBaseCachedEntrypoint = {
      dependencies: new Map([['./a', { resolved: A }]]),
    };
    first.change(B);
    [first, second].forEach(({ facets, graph }) => {
      facets.entrypoints.set(key, entrypoint);
      graph.recordPublication(key, entrypoint);
    });

    second.change(A);
    expect(second.graph.facet(node, 'entrypoints')).toBeUndefined();
    expect(first.graph.facet(node, 'entrypoints')).toBe(entrypoint);
  });

  it('forgets facets and edges for a new key salt, but keeps generations and fingerprints', () => {
    const { change, graph, isCurrent, recordExports } = createGraph();
    recordExports(A, { [X]: 'output' });
    graph.recordContentHash(toRequestId(X), 'fs', 'hash of x');
    change(X);
    recordExports(A, { [X]: 'output' });

    graph.resetForKeySalt();

    expect(graph.facetDependencies(toCacheKey(A, null))).toEqual(new Set());
    expect(isCurrent(A)).toBe(false);
    expect(graph.changedAt(toDiskPath(X))).toBe(1);
    expect(graph.contentHash(toRequestId(X))).toEqual({ fs: 'hash of x' });
    expect(graph.fileStat(toRequestId(X))).toBeDefined();
  });
});
