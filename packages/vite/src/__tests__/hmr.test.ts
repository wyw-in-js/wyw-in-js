import path from 'path';

import type { HostWarning } from '@wyw-in-js/transform';

import { createFakeHostSessions, withCss } from './transformMock';

const fake = createFakeHostSessions();

const createReloadTarget = () => ({
  moduleGraph: { getModuleById: jest.fn() },
  reloadModule: jest.fn(),
});

const loadWywInJS = () => import('../index?hmr-test');

jest.mock('vite', () =>
  require('./viteMock').createViteMock({
    optimizeDeps: jest.fn(),
  })
);

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

describe('vite HMR', () => {
  beforeEach(() => {
    fake.reset();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('defers reloadModule for generated CSS until after the transform', async () => {
    const { default: wywInJS } = await loadWywInJS();
    fake.answer = () => withCss('export const x = 1;', '.a{color:red;}');

    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const expectedCssFilename = path
      .normalize(`${entryId.replace(/\.[jt]sx?$/, '')}.wyw-in-js.css`)
      .replace(/\\/g, path.posix.sep);

    const environment = createReloadTarget();
    environment.moduleGraph.getModuleById.mockImplementation((id: string) => ({
      id,
    }));

    const plugin = wywInJS();
    plugin.configResolved?.({
      root,
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);
    plugin.configureServer?.({
      moduleGraph: { getModuleById: jest.fn() },
    } as any);

    await plugin.transform?.call(
      { environment, warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    expect(environment.reloadModule).not.toHaveBeenCalled();

    jest.runOnlyPendingTimers();

    expect(environment.moduleGraph.getModuleById).toHaveBeenCalledWith(
      expectedCssFilename
    );
    expect(environment.reloadModule).toHaveBeenCalledTimes(1);
  });

  it('does not reload CSS when generated CSS is unchanged', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');

    const environment = createReloadTarget();
    environment.moduleGraph.getModuleById.mockImplementation((id: string) => ({
      id,
    }));

    const plugin = wywInJS();
    plugin.configResolved?.({
      root,
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);
    plugin.configureServer?.({
      moduleGraph: { getModuleById: jest.fn() },
    } as any);

    fake.answer = () => withCss('export const x = 1;', '.a{color:red;}');

    await plugin.transform?.call(
      { environment, warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );
    jest.runOnlyPendingTimers();
    expect(environment.reloadModule).toHaveBeenCalledTimes(1);

    environment.reloadModule.mockClear();
    environment.moduleGraph.getModuleById.mockClear();

    fake.answer = () => withCss('export const x = 2;', '.a{color:red;}');

    await plugin.transform?.call(
      { environment, warn: jest.fn() } as any,
      'console.log("test2")',
      entryId
    );
    jest.runOnlyPendingTimers();

    expect(environment.reloadModule).not.toHaveBeenCalled();
  });

  it('falls back to devServer moduleGraph when transform context has no environment', async () => {
    const { default: wywInJS } = await loadWywInJS();
    fake.answer = () => withCss('export const x = 1;', '.a{color:red;}');

    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const expectedCssFilename = path
      .normalize(`${entryId.replace(/\.[jt]sx?$/, '')}.wyw-in-js.css`)
      .replace(/\\/g, path.posix.sep);

    const getModuleById = jest
      .fn()
      .mockImplementation((id: string) => ({ id }));
    const reloadModule = jest.fn();

    const plugin = wywInJS();
    plugin.configResolved?.({
      root,
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);
    plugin.configureServer?.({
      moduleGraph: { getModuleById },
      reloadModule,
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    expect(reloadModule).not.toHaveBeenCalled();

    jest.runOnlyPendingTimers();

    expect(getModuleById).toHaveBeenCalledWith(expectedCssFilename);
    expect(reloadModule).toHaveBeenCalledTimes(1);
  });
  it('emits metadata sidecars during build when the transform returns metadata', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const emitFile = jest.fn();

    fake.answer = () =>
      withCss('export const x = 1;', '.a{color:red;}', {
        metadata: {
          dependencies: [],
          processors: [
            {
              artifacts: [['meta', { className: 'entry_a' }]],
              className: 'entry_a',
              displayName: 'entry',
              start: { column: 0, line: 1 },
            },
          ],
          replacements: [],
          rules: {
            '.entry_a': {
              className: 'entry_a',
              cssText: 'color:red;',
              displayName: 'entry',
              start: { column: 0, line: 1 },
            },
          },
        },
      });

    const plugin = wywInJS({ outputMetadata: true });
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).toHaveBeenCalledWith({
      fileName: 'src/entry.wyw-in-js.json',
      source: expect.stringContaining('"source": "src/entry.tsx"'),
      type: 'asset',
    });
    expect(emitFile).toHaveBeenCalledWith({
      fileName: 'src/entry.wyw-in-js.json',
      source: expect.stringContaining('"cssFile": "src/entry.wyw-in-js.css"'),
      type: 'asset',
    });
  });

  it('reports pipeline warnings and processor diagnostics of a transform', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const warn = jest.fn();

    fake.answer = () => ({
      changed: true,
      code: 'export const x = 1;',
      warnings: [
        {
          filename: entryId,
          message: 'Something went wrong in the pipeline.',
          severity: 'warning',
          source: 'pipeline',
        },
        {
          category: 'dx-style/raw-color',
          className: 'entry_a',
          displayName: 'entry',
          filename: entryId,
          message: 'Use a design token instead of a raw color.',
          severity: 'warning',
          source: 'processor',
          start: { column: 4, line: 2 },
        },
      ],
    });

    const plugin = wywInJS();
    plugin.configResolved?.({
      root,
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    await plugin.transform?.call(
      { warn } as any,
      'console.log("test")',
      entryId
    );

    expect(warn.mock.calls).toEqual([
      ['Something went wrong in the pipeline.'],
      [
        {
          id: entryId,
          loc: {
            column: 4,
            file: entryId,
            line: 2,
          },
          message:
            '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.',
          pluginCode: 'dx-style/raw-color',
        },
      ],
    ]);
  });

  it('reports the warnings of a failed transform through the warn of its call', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const warn = jest.fn();
    const warning: HostWarning = {
      filename: entryId,
      message: '[wyw-runner:vm(theme.js) stderr] theme is evaluated',
      severity: 'warning',
      source: 'pipeline',
    };

    fake.answer = ({ context, input }) => {
      input.onWarning?.(warning, context);
      throw new Error('theme failed');
    };

    const plugin = wywInJS();
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    await expect(
      plugin.transform?.call({ warn } as any, 'console.log("test")', entryId)
    ).rejects.toThrow('theme failed');
    expect(warn.mock.calls).toEqual([
      ['[wyw-runner:vm(theme.js) stderr] theme is evaluated'],
    ]);
  });

  it('clears stale metadata sidecars when a file stops producing metadata', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const emitFile = jest.fn();

    const plugin = wywInJS({ outputMetadata: true });
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    fake.answerOnce(() =>
      withCss('export const x = 1;', '.a{color:red;}', {
        metadata: {
          dependencies: [],
          processors: [],
          replacements: [],
          rules: {},
        },
      })
    );

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    // Without CSS metadata the file is not transformed.
    fake.answerOnce(() => ({}));

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).not.toHaveBeenCalled();
  });

  it('clears stale metadata sidecars between rebuilds when a file disappears from the graph', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const emitFile = jest.fn();

    const plugin = wywInJS({ outputMetadata: true });
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    plugin.buildStart?.call({} as any);

    fake.answerOnce(() =>
      withCss('export const x = 1;', '.a{color:red;}', {
        metadata: {
          dependencies: [],
          processors: [],
          replacements: [],
          rules: {},
        },
      })
    );

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).toHaveBeenCalledTimes(1);

    emitFile.mockClear();

    plugin.buildStart?.call({} as any);
    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).not.toHaveBeenCalled();
  });

  it('uses safe metadata asset paths for sources outside Vite root', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = path.join(path.sep, 'repo', 'app');
    const entryId = path.join(
      path.sep,
      'repo',
      'packages',
      'ui',
      'src',
      'entry.tsx'
    );
    const emitFile = jest.fn();

    fake.answer = () =>
      withCss('export const x = 1;', '.a{color:red;}', {
        metadata: {
          dependencies: [],
          processors: [],
          replacements: [],
          rules: {},
        },
      });

    const plugin = wywInJS({ outputMetadata: true });
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).toHaveBeenCalledWith({
      fileName:
        '_wyw-in-js/external/__up__/packages/ui/src/entry.wyw-in-js.json',
      source: expect.stringContaining(
        '"source": "../packages/ui/src/entry.tsx"'
      ),
      type: 'asset',
    });
    expect(emitFile).toHaveBeenCalledWith({
      fileName:
        '_wyw-in-js/external/__up__/packages/ui/src/entry.wyw-in-js.json',
      source: expect.stringContaining(
        '"cssFile": "../packages/ui/src/entry.wyw-in-js.css"'
      ),
      type: 'asset',
    });
  });

  it('normalizes metadata filenames for supported module extensions', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.mts');
    const emitFile = jest.fn();

    fake.answer = () =>
      withCss('export const x = 1;', '.a{color:red;}', {
        metadata: {
          dependencies: [],
          processors: [],
          replacements: [],
          rules: {},
        },
      });

    const plugin = wywInJS({ outputMetadata: true });
    plugin.configResolved?.({
      root,
      mode: 'production',
      command: 'build',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
      build: { cssCodeSplit: true, rollupOptions: {} },
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile).toHaveBeenCalledWith({
      fileName: 'src/entry.wyw-in-js.json',
      source: expect.stringContaining('"source": "src/entry.mts"'),
      type: 'asset',
    });
    expect(emitFile).toHaveBeenCalledWith({
      fileName: 'src/entry.wyw-in-js.json',
      source: expect.stringContaining('"cssFile": "src/entry.wyw-in-js.css"'),
      type: 'asset',
    });
  });
});
