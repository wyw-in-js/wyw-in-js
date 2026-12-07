import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, normalize } from 'path';

import type { Plugin } from 'vite';

import { createFakeHostSessions, withCss } from './transformMock';

const fake = createFakeHostSessions();
const optimizeDepsMock = jest.fn();
const syncResolveMock = jest.fn();

let requestedId = '/@react-refresh';
let requestedImporter = '/entry.tsx';

const loadWywInJS = () => import('../index?async-resolve-test');

// Where Node resolution, which the plugin falls back to, finds a package.
const nodeResolved = (what: string) =>
  join(__dirname, 'node_modules', `${what}.js`);

const createLogger = () => {
  const log = (() => undefined) as unknown as ((...args: unknown[]) => void) & {
    extend: (...args: unknown[]) => unknown;
  };

  log.extend = () => log;
  return log;
};

jest.mock('@wyw-in-js/shared', () => ({
  __esModule: true,
  asyncResolverFactory: (onResolve: any, mapper: any) => {
    const memoized = new WeakMap<any, any>();
    return (resolveFn: any) => {
      if (!memoized.has(resolveFn)) {
        memoized.set(
          resolveFn,
          (what: string, importer: string, stack: string[]) =>
            Promise.resolve(resolveFn(...mapper(what, importer, stack))).then(
              (resolved) => onResolve(resolved, what, importer, stack)
            )
        );
      }
      return memoized.get(resolveFn);
    };
  },
  logger: createLogger(),
  mergeOxcResolverAlias: (oxcOptions: any, nativeAlias: any) => ({
    ...oxcOptions,
    resolver: {
      ...(oxcOptions?.resolver ?? {}),
      alias: {
        ...nativeAlias,
        ...(oxcOptions?.resolver?.alias ?? {}),
      },
    },
  }),
  syncResolve: (...args: unknown[]) => syncResolveMock(...args),
  toNativeResolverAlias: (alias: any) => {
    const entries = Array.isArray(alias)
      ? alias
      : Object.entries(alias ?? {}).map(([find, replacement]) => ({
          find,
          replacement,
        }));

    return Object.fromEntries(
      entries
        .filter(
          (entry: any) =>
            typeof entry.find === 'string' &&
            typeof entry.replacement === 'string'
        )
        .map((entry: any) => [entry.find, [entry.replacement]])
    );
  },
}));

jest.mock('vite', () =>
  require('./viteMock').createViteMock({
    optimizeDeps: (...args: unknown[]) => optimizeDepsMock(...args),
  })
);

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

// The root imports `requestedId` for evaluation. Like the session, the fake
// resolves that dependency through the resolver the plugin gave it, and the
// output lists it without its query, or as unresolved on a miss.
const answerWithDependency = () => {
  fake.answer = async ({ context, input }) => {
    const resolved = await input.bundler
      .resolve(
        { importer: requestedImporter, specifier: requestedId, stack: [] },
        context
      )
      .catch(() => null);
    return withCss('export {};', '.root{}', {
      dependencies: resolved === null ? [] : [resolved.split('?', 1)[0]],
      unresolved: resolved === null ? [requestedId] : [],
    });
  };
};

type HotUpdate = (ctx: {
  file: string;
  modules: [];
}) => Array<{ id: string }> | undefined;

const startServer = (plugin: Plugin, server: object = {}) =>
  plugin.configureServer?.({
    moduleGraph: { getModuleById: (id: string) => ({ id }) },
    reloadModule: async () => undefined,
    ...server,
  } as any);

// The modules HMR transforms again when `file` changes.
const refreshedBy = (plugin: Plugin, file: string) =>
  ((plugin.handleHotUpdate as HotUpdate)({ file, modules: [] }) ?? []).map(
    (module) => module.id
  );

describe('vite asyncResolve', () => {
  beforeEach(() => {
    optimizeDepsMock.mockClear();
    syncResolveMock.mockReset();
    syncResolveMock.mockImplementation(nodeResolved);
    requestedId = '/@react-refresh';
    requestedImporter = '/entry.tsx';
    fake.reset();
    answerWithDependency();
  });

  it('ignores Vite virtual ids like /@react-refresh', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();

    const resolveFn = jest.fn().mockResolvedValue('/@react-refresh');
    plugin.configResolved({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => resolveFn,
    } as any);
    startServer(plugin);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(optimizeDepsMock).not.toHaveBeenCalled();
    expect(refreshedBy(plugin, '/entry.tsx')).toEqual(['/entry.tsx']);
    expect(refreshedBy(plugin, '/@react-refresh')).toEqual([]);
  });

  it('falls back to syncResolve when Vite resolves to missing cache entry', async () => {
    const { default: wywInJS } = await loadWywInJS();
    requestedId = 'react';
    const cacheDir = join(__dirname, '.vite-cache');
    const missingCacheEntry = join(cacheDir, 'deps', 'react.js');
    const resolveFn = jest
      .fn()
      .mockResolvedValue(`${missingCacheEntry}?v=deadbeef`);

    const plugin = wywInJS();
    plugin.configResolved({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      cacheDir,
      createResolver: () => resolveFn,
    } as any);
    startServer(plugin);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(optimizeDepsMock).not.toHaveBeenCalled();
    expect(refreshedBy(plugin, nodeResolved('react'))).toEqual(['/entry.tsx']);
    expect(refreshedBy(plugin, missingCacheEntry)).toEqual([]);
  });

  it('waits for depsOptimizer to finish processing optimized deps files', async () => {
    const { default: wywInJS } = await loadWywInJS();
    requestedId = 'react';

    const cacheDir = mkdtempSync(join(tmpdir(), 'wyw-vite-cache-'));
    try {
      const missingCacheEntry = join(cacheDir, 'deps', 'react.js');
      const resolveFn = jest
        .fn()
        .mockResolvedValue(`${missingCacheEntry}?v=deadbeef`);

      const processing = new Promise<void>((resolve) => {
        setTimeout(() => {
          mkdirSync(join(cacheDir, 'deps'), { recursive: true });
          writeFileSync(missingCacheEntry, 'export default {};', 'utf8');
          resolve();
        }, 0);
      });

      const depsOptimizer = {
        init: jest.fn().mockResolvedValue(undefined),
        isOptimizedDepFile: jest.fn().mockReturnValue(true),
        scanProcessing: Promise.resolve(),
        metadata: {
          depInfoList: [{ file: missingCacheEntry, processing }],
        },
      };

      const plugin = wywInJS();
      plugin.configResolved({
        root: process.cwd(),
        mode: 'development',
        command: 'serve',
        base: '/',
        cacheDir,
        createResolver: () => resolveFn,
      } as any);
      startServer(plugin, { environments: { client: { depsOptimizer } } });

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("test")',
        '/entry.tsx'
      );

      expect(optimizeDepsMock).not.toHaveBeenCalled();
      expect(refreshedBy(plugin, missingCacheEntry)).toEqual(['/entry.tsx']);
      expect(refreshedBy(plugin, nodeResolved('react'))).toEqual([]);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('resolves Vite /@fs ids to real file paths', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();

    const resolveFn = jest.fn().mockImplementation((id: string) => id);
    plugin.configResolved({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => resolveFn,
    } as any);
    startServer(plugin);

    const tempDir = mkdtempSync(join(tmpdir(), 'wyw-vite-fs-'));
    try {
      const filePath = join(tempDir, 'Flex.ts');
      writeFileSync(filePath, 'export const Flex = () => null;', 'utf8');

      const viteFsId = `/@fs/${filePath.replace(/\\/g, '/')}`;
      requestedId = viteFsId;

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("test")',
        '/entry.tsx'
      );

      expect(refreshedBy(plugin, normalize(filePath))).toEqual(['/entry.tsx']);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not fall back to node resolve for query ids', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();
    const resolveFn = jest.fn().mockResolvedValue('/assets/icon.svg?raw');

    plugin.configResolved({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => resolveFn,
    } as any);
    startServer(plugin);

    requestedId = '/assets/icon.svg?raw';

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(refreshedBy(plugin, '/assets/icon.svg')).toEqual(['/entry.tsx']);
  });

  it('resolves with the resolver of the latest configResolved', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();

    const tempDir = mkdtempSync(join(tmpdir(), 'wyw-vite-resolver-'));
    try {
      const fileA = join(tempDir, 'a.ts');
      const fileB = join(tempDir, 'b.ts');
      writeFileSync(fileA, 'export {}', 'utf8');
      writeFileSync(fileB, 'export {}', 'utf8');

      const resolveFnA = jest.fn().mockResolvedValue(fileA);
      plugin.configResolved({
        root: process.cwd(),
        mode: 'development',
        command: 'serve',
        base: '/',
        createResolver: () => resolveFnA,
      } as any);
      startServer(plugin);

      requestedId = 'a';

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("a")',
        '/entry.tsx'
      );

      expect(refreshedBy(plugin, normalize(fileA))).toEqual(['/entry.tsx']);

      const resolveFnB = jest.fn().mockResolvedValue(fileB);
      plugin.configResolved({
        root: process.cwd(),
        mode: 'development',
        command: 'serve',
        base: '/',
        createResolver: () => resolveFnB,
      } as any);

      requestedId = 'b';

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("b")',
        '/entry.tsx'
      );

      expect(refreshedBy(plugin, normalize(fileB))).toEqual(['/entry.tsx']);
      expect(refreshedBy(plugin, normalize(fileA))).toEqual([]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
