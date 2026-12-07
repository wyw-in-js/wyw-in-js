import path from 'path';

import { createFakeHostSessions, withCss } from './transformMock';

const fake = createFakeHostSessions();

const loadWywInJS = () => import('../index?watch-files-test');

jest.mock('vite', () => require('./viteMock').createViteMock());

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

const root = process.cwd();
const entryId = path.join(root, 'src', 'entry.tsx');
const themeFile = path.join(root, 'src', 'theme.ts');
const paletteFile = path.join(root, 'src', 'palette.ts');
const runtimeFile = path.join(root, 'src', 'runtime.ts');

// Resolved and without `?query`, as a session gives them.
const dependencies = [
  themeFile,
  path.join(root, 'node_modules', 'tokens', 'index.js'),
  runtimeFile,
  '\0virtual',
  paletteFile,
  path.join(root, 'node_modules', 'lib', 'index.js'),
  'relative/file.ts',
];

const createContext = () => ({
  addWatchFile: jest.fn(),
  warn: jest.fn(),
});

const createPlugin = async (command: 'build' | 'serve') => {
  const { default: wywInJS } = await loadWywInJS();
  const plugin = wywInJS();
  plugin.configResolved?.({
    root,
    mode: command === 'build' ? 'production' : 'development',
    command,
    base: '/',
    build: { watch: command === 'build' ? {} : null },
    createResolver: () => jest.fn().mockResolvedValue(undefined),
  } as any);

  return plugin;
};

describe('vite watch files', () => {
  beforeEach(() => {
    fake.reset();
    fake.answer = () =>
      withCss('export const x = 1;', '.a{color:red;}', { dependencies });
  });

  it('registers evaluated dependencies outside node_modules in build', async () => {
    const plugin = await createPlugin('build');
    const ctx = createContext();

    await plugin.transform?.call(ctx as any, 'code', entryId);

    expect(ctx.addWatchFile.mock.calls).toEqual([
      [themeFile],
      [runtimeFile],
      [paletteFile],
    ]);
  });

  it('registers dependencies of a transform without CSS in build', async () => {
    fake.answer = () => ({
      changed: true,
      code: 'export const x = 1;',
      dependencies,
    });
    const plugin = await createPlugin('build');
    const ctx = createContext();

    await plugin.transform?.call(ctx as any, 'code', entryId);

    expect(ctx.addWatchFile.mock.calls).toEqual([
      [themeFile],
      [runtimeFile],
      [paletteFile],
    ]);
  });

  it('leaves the module graph to HMR in serve', async () => {
    const plugin = await createPlugin('serve');
    const entryModule = { file: entryId, id: entryId };
    plugin.configureServer?.({
      moduleGraph: {
        getModuleById: (id: string) => (id === entryId ? entryModule : null),
      },
    } as any);
    const ctx = createContext();

    await plugin.transform?.call(ctx as any, 'code', entryId);

    expect(ctx.addWatchFile).not.toHaveBeenCalled();
    expect(
      (plugin.handleHotUpdate as any)({ file: themeFile, modules: [] })
    ).toEqual([entryModule]);
  });

  it('updates by HMR only the roots that produced CSS', async () => {
    const plugin = await createPlugin('serve');
    const modules: Record<string, object> = {
      [entryId]: { file: entryId, id: entryId },
    };
    const plainId = path.join(root, 'src', 'plain.tsx');
    modules[plainId] = { file: plainId, id: plainId };
    plugin.configureServer?.({
      moduleGraph: { getModuleById: (id: string) => modules[id] ?? null },
    } as any);

    await plugin.transform?.call(createContext() as any, 'code', entryId);
    fake.answerOnce(() => ({
      changed: true,
      code: 'export const y = 1;',
      dependencies: [themeFile],
    }));
    await plugin.transform?.call(createContext() as any, 'code', plainId);

    expect(
      (plugin.handleHotUpdate as any)({ file: themeFile, modules: [] })
    ).toEqual([modules[entryId]]);
  });
});
