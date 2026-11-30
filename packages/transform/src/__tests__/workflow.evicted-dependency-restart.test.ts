import * as babel from '@babel/core';
import dedent from 'dedent';

import { logger } from '@wyw-in-js/shared';
import type { StrictOptions } from '@wyw-in-js/shared';

import { TransformCacheCollection } from '../cache';
import { Entrypoint } from '../transform/Entrypoint';
import type { LoadAndParseFn } from '../transform/Entrypoint.types';
import type { Services } from '../transform/types';
import { EventEmitter } from '../utils/EventEmitter';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

const pluginOptions: StrictOptions = {
  babelOptions: {
    babelrc: false,
    configFile: false,
    presets: [
      ['@babel/preset-env', { loose: true }],
      '@babel/preset-typescript',
    ],
  },
  displayName: false,
  extensions: ['.cjs', '.js', '.jsx', '.ts', '.tsx'],
  features: {
    dangerousCodeRemover: true,
    globalCache: true,
    happyDOM: true,
    softErrors: false,
    useBabelConfigs: true,
    useWeakRefInEval: true,
  },
  highPriorityPlugins: [],
  rules: [],
};

const createServices = (
  cache: TransformCacheCollection,
  filename: string
): Services => {
  const loadAndParseFn: LoadAndParseFn = (services, name, loadedCode) => ({
    get ast() {
      return services.babel.parseSync(loadedCode ?? '', {
        filename: name,
        presets: [
          ['@babel/preset-env', { loose: true }],
          '@babel/preset-typescript',
        ],
      })!;
    },
    code: loadedCode!,
    evaluator: jest.fn(),
    evalConfig: {},
  });

  return {
    babel,
    cache,
    emitWarning: jest.fn(),
    loadAndParseFn,
    log: logger,
    eventEmitter: EventEmitter.dummy,
    options: {
      filename,
      pluginOptions,
    },
  };
};

// The cache-level tests prove the fixed point in
// `TransformCacheCollection`; this test drives the production
// `Entrypoint.createRoot` / `Entrypoint.innerCreate` path and verifies that
// repeated requests for the parent converge instead of regenerating it.
//
// The eviction below models the states produced by two call sites:
//   - packages/transform/src/transform/generators/workflow.ts:71/:115
//     (`cache.delete('entrypoints', ...)`, a root bundler pass over a plain
//     dependency)
//   - packages/vite/src/index.ts:977 (`handleHotUpdate` invalidates every
//     dependency of every affected module, changed or not)
describe('evicted-but-unchanged dependency no longer defeats entrypoint caching', () => {
  it('reuses the parent entrypoint across repeated requests, even after its dependency is evicted, as long as the dependency is unchanged', () => {
    const parentFile = '/project/parent.ts';
    const depFile = '/project/dep.ts';
    const depSource = dedent`export const val = 'stable';`;
    const fileSystem = new MemoryFileSystem({
      [depFile]: depSource,
      [parentFile]: dedent`
        import { val } from './dep';
        export const result = val;
      `,
    });

    const cache = new TransformCacheCollection({ fileSystem });

    const depServices = createServices(cache, depFile);
    const depCode = fileSystem.readFile(depFile);
    const depEntrypoint = Entrypoint.createRoot(
      depServices,
      depFile,
      ['val'],
      depCode
    );
    // The real workflow evicts a plain dependency only after its transform
    // completed. That completion is what makes its dependency graph safe to
    // retain; a merely-created entrypoint is intentionally still unknown.
    depEntrypoint.setTransformResult({ code: depCode, metadata: null });

    // Record the dependency's `fs` content hash + mtime, exactly as
    // `processImports.ts`'s cached-dependency reuse check
    // (`cache.checkFreshness`) does for every dependency on every pass.
    // This is what makes the later eviction land in the mtime-gated branch
    // of `didDependencyChange` (`cache.ts:426-505`) that contains the bug.
    cache.checkFreshness(depFile, depFile);

    const parentServices = createServices(cache, parentFile);
    const parentCode = fileSystem.readFile(parentFile);
    const firstEntrypoint = Entrypoint.createRoot(
      parentServices,
      parentFile,
      ['result'],
      parentCode
    );
    firstEntrypoint.addDependency({
      only: ['val'],
      resolved: depFile,
      source: './dep',
    });

    // Simulate the eviction both real call sites perform: drop the
    // dependency's *entrypoint* only. Its recorded content hash and mtime
    // (set by `Entrypoint.createRoot` above) are untouched, and the file
    // on disk is never written to again in this test.
    cache.invalidateForFile(depFile);

    fileSystem.clearLog();
    const depReadCountBefore = () =>
      fileSystem.reads.filter((p) => p === depFile).length;

    const generations: number[] = [firstEntrypoint.generation];

    // Repeatedly re-request the parent, exactly as a watch-mode rebuild or
    // a superseding create-during-processing retry would. Before the fix,
    // this never converged: each call saw `changed === true` from the
    // permanently-"changed" dependency and manufactured a brand new
    // superseding entrypoint, forever, though nothing changed on disk.
    for (let i = 0; i < 10; i += 1) {
      const next = Entrypoint.createRoot(
        parentServices,
        parentFile,
        ['result'],
        parentCode
      );
      generations.push(next.generation);
    }

    // Converges: the dependency's absence is recognized as stale cache
    // state rather than a real change, so the same entrypoint (and
    // generation) is reused across every one of these ten re-requests.
    for (let i = 1; i < generations.length; i += 1) {
      expect(generations[i]).toBe(generations[0]);
    }

    // The fix trades an unbounded number of full parent re-synthesis passes
    // for, at most, one cheap content-hash read of the dependency per check
    // (`didFileContentHashChange`) -- and the dependency's content on disk
    // never actually changed across any of them.
    expect(depReadCountBefore()).toBeLessThanOrEqual(generations.length);
    expect(fileSystem.readFile(depFile)).toBe(depSource);
  });
});
