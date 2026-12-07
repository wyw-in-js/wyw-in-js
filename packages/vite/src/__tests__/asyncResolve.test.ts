import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, normalize } from 'path';

import { createFakeHostSessions } from './transformMock';

const fake = createFakeHostSessions();
const optimizeDepsMock = jest.fn();
const asyncResolveResults: Array<string | null> = [];
const syncResolveMock = jest.fn();

let requestedId = '/@react-refresh';
let requestedImporter = '/entry.tsx';

const loadWywInJS = () => import('../index?async-resolve-test');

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

// Resolves a dependency the way the engine does, through the resolver the
// plugin gave the session.
const resolveThroughSession = () => {
  fake.answer = async ({ context, input }) => {
    const resolved = await input.bundler.resolve(
      { importer: requestedImporter, specifier: requestedId, stack: [] },
      context
    );
    asyncResolveResults.push(resolved);
    return {};
  };
};

describe('vite asyncResolve', () => {
  beforeEach(() => {
    optimizeDepsMock.mockClear();
    syncResolveMock.mockClear();
    asyncResolveResults.length = 0;
    requestedId = '/@react-refresh';
    requestedImporter = '/entry.tsx';
    fake.reset();
    resolveThroughSession();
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

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(optimizeDepsMock).not.toHaveBeenCalled();
    expect(asyncResolveResults).toContain(null);
  });

  it('falls back to syncResolve when Vite resolves to missing cache entry', async () => {
    const { default: wywInJS } = await loadWywInJS();
    requestedId = 'react';
    const cacheDir = join(__dirname, '.vite-cache');
    const missingCacheEntry = join(cacheDir, 'deps', 'react.js');
    const fallbackPath = join(__dirname, 'node_modules', 'react.js');
    const resolveFn = jest
      .fn()
      .mockResolvedValue(`${missingCacheEntry}?v=deadbeef`);

    syncResolveMock.mockReturnValue(fallbackPath);

    const plugin = wywInJS();
    plugin.configResolved({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      cacheDir,
      createResolver: () => resolveFn,
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(optimizeDepsMock).not.toHaveBeenCalled();
    expect(syncResolveMock).toHaveBeenCalledWith('react', '/entry.tsx', []);
    expect(asyncResolveResults).toContain(fallbackPath);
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
      plugin.configureServer?.({
        environments: { client: { depsOptimizer } },
      } as any);

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("test")',
        '/entry.tsx'
      );

      expect(optimizeDepsMock).not.toHaveBeenCalled();
      expect(syncResolveMock).not.toHaveBeenCalled();
      expect(asyncResolveResults).toContain(missingCacheEntry);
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

      expect(syncResolveMock).not.toHaveBeenCalled();
      expect(asyncResolveResults).toContain(normalize(filePath));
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

    requestedId = '/assets/icon.svg?raw';

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      '/entry.tsx'
    );

    expect(syncResolveMock).not.toHaveBeenCalled();
    expect(asyncResolveResults).toContain('/assets/icon.svg');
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

      requestedId = 'a';

      await plugin.transform?.call(
        { warn: jest.fn() } as any,
        'console.log("a")',
        '/entry.tsx'
      );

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

      expect(asyncResolveResults).toEqual([normalize(fileA), normalize(fileB)]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
