import path from 'path';

import { createFakeHostSessions, withCss } from './transformMock';
import type { Answer } from './transformMock';

// Route splitters cut one file into several modules that differ in the query
// alone, each with a text of its own.

const fake = createFakeHostSessions();

const loadWywInJS = () => import('../index?split-modules-test');

jest.mock('vite', () => require('./viteMock').createViteMock());

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

const root = process.cwd();
const routeId = path.join(root, 'src', 'route.tsx');
const componentId = `${routeId}?tsr-split=component`;
const errorId = `${routeId}?tsr-split=errorComponent`;
const themeFile = path.join(root, 'src', 'theme.ts');

const metadata = {
  dependencies: [],
  processors: [],
  replacements: [],
  rules: {},
};

const createPlugin = async (command: 'build' | 'serve') => {
  const { default: wywInJS } = await loadWywInJS();
  const plugin = wywInJS({ outputMetadata: true });
  plugin.configResolved?.({
    root,
    mode: command === 'build' ? 'production' : 'development',
    command,
    base: '/',
    build: { cssCodeSplit: true, rollupOptions: {} },
    createResolver: () => jest.fn().mockResolvedValue(undefined),
  } as any);

  return plugin;
};

type TestPlugin = Awaited<ReturnType<typeof createPlugin>>;

const transform = async (plugin: TestPlugin, url: string, code = 'code') =>
  (await plugin.transform?.call({ warn: jest.fn() } as any, code, url)) as
    | { code: string }
    | undefined;

/** The id of the stylesheet that the transformed module imports. */
const cssIdOf = (result: { code: string } | undefined): string =>
  JSON.parse(/import (".*\.css");\n$/.exec(result?.code ?? '')?.[1] ?? 'null');

/** Gives each part a rule with its own query. */
const answerWithText: Answer = ({ file }) =>
  withCss('export {};', `.${file.code}{color:red;}`, { metadata });

describe('vite modules that differ in the query', () => {
  beforeEach(() => {
    fake.reset();
    fake.answer = answerWithText;
  });

  it('gives every part of a file a stylesheet of its own', async () => {
    const plugin = await createPlugin('serve');

    const ids = [
      cssIdOf(await transform(plugin, routeId, 'shell')),
      cssIdOf(await transform(plugin, componentId, 'page')),
      cssIdOf(await transform(plugin, errorId, 'failure')),
    ];

    expect(ids.map((id) => (plugin.load as any)(id))).toEqual([
      '.shell{color:red;}',
      '.page{color:red;}',
      '.failure{color:red;}',
    ]);
    expect(ids[0]).toBe(path.join(root, 'src', 'route.wyw-in-js.css'));
  });

  it('gives a part the same name each time, without its query', async () => {
    const plugin = await createPlugin('serve');

    const id = cssIdOf(await transform(plugin, componentId));

    expect(id).toMatch(/\/src\/route\.[\da-f]{8}\.wyw-in-js\.css$/);
    expect(cssIdOf(await transform(plugin, componentId))).toBe(id);
    expect(cssIdOf(await transform(plugin, `${componentId}&v=1a2b`))).toBe(id);
    expect(
      cssIdOf(await transform(plugin, `${routeId}?v=1a2b&tsr-split=component`))
    ).toBe(id);
  });

  it.each([
    ['a version of the dependency optimizer', routeId, `${routeId}?v=1a2b`],
    ['a worker', routeId, `${routeId}?worker_file&type=module`],
    ['an inline worker', routeId, `${routeId}?worker&inline`],
    [
      'a block of a component file',
      path.join(root, 'src', 'Card.vue'),
      path.join(root, 'src', 'Card.vue?vue&type=script&setup=true&lang.ts'),
    ],
    [
      'a block of a component that is a file of its own',
      routeId,
      `${routeId}?vue&type=script&src=true&lang.tsx`,
    ],
  ])('keeps the name of the file for %s', async (_, file, url) => {
    const plugin = await createPlugin('serve');

    expect(cssIdOf(await transform(plugin, url))).toBe(
      cssIdOf(await transform(plugin, file))
    );
  });

  it('emits a metadata sidecar for every part', async () => {
    const plugin = await createPlugin('build');
    const emitFile = jest.fn();

    await transform(plugin, routeId);
    const cssId = cssIdOf(await transform(plugin, componentId));
    fake.answerOnce(() => ({}));
    await transform(plugin, `${routeId}?raw`);
    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    const cssFile = path.posix.relative(root, cssId);
    expect(emitFile.mock.calls.map(([asset]) => asset)).toEqual([
      {
        fileName: 'src/route.wyw-in-js.json',
        source: expect.stringContaining('"cssFile": "src/route.wyw-in-js.css"'),
        type: 'asset',
      },
      {
        fileName: cssFile.replace(/\.css$/, '.json'),
        source: expect.stringContaining(`"cssFile": "${cssFile}"`),
        type: 'asset',
      },
    ]);
  });

  it('keeps the sidecar of a component file whose style block has none', async () => {
    const plugin = await createPlugin('build');
    const emitFile = jest.fn();
    const card = path.join(root, 'src', 'Card.vue');

    await transform(plugin, `${card}?vue&type=script&setup=true&lang.ts`);
    fake.answerOnce(() => ({}));
    await transform(plugin, `${card}?vue&type=style&index=0&lang.css`);
    plugin.generateBundle?.call({ emitFile } as any, {} as any, {} as any);

    expect(emitFile.mock.calls.map(([asset]) => asset.fileName)).toEqual([
      'src/Card.vue.wyw-in-js.json',
    ]);
  });

  it('restores the css import of a part in preserveModules chunks', async () => {
    const plugin = await createPlugin('build');
    const output = { format: 'es', preserveModules: true };

    const names = await Promise.all(
      [routeId, componentId].map(async (id) =>
        path.basename(cssIdOf(await transform(plugin, id)))
      )
    );
    const bundle: Record<string, any> = {};
    [routeId, componentId].forEach((id, index) => {
      const fileName = `route${index}.js`;
      bundle[fileName] = {
        type: 'chunk',
        fileName,
        code: 'export {};\n',
        facadeModuleId: id,
        moduleIds: [id],
      };
      bundle[names[index]] = {
        type: 'asset',
        fileName: names[index],
        name: path.join(root, 'src', names[index]),
        source: '',
      };
    });
    plugin.generateBundle?.call(
      { emitFile: jest.fn() } as any,
      output as any,
      bundle as any,
      false as never
    );

    expect([bundle['route0.js'].code, bundle['route1.js'].code]).toEqual(
      names.map((name) => `import "./${name}";\nexport {};\n`)
    );
  });

  it('updates by HMR every part that depends on the edited file', async () => {
    const plugin = await createPlugin('serve');
    const modules = new Map(
      [routeId, componentId, errorId].map((id) => [id, { file: routeId, id }])
    );
    plugin.configureServer?.({
      moduleGraph: { getModuleById: (id: string) => modules.get(id) ?? null },
    } as any);
    const dependOnTheme = () =>
      withCss('export {};', '.a{color:red;}', { dependencies: [themeFile] });

    fake.answerOnce(dependOnTheme);
    await transform(plugin, componentId);
    fake.answerOnce(dependOnTheme);
    await transform(plugin, errorId);
    // The last part of the file does not depend on the theme.
    await transform(plugin, routeId);

    expect(
      (plugin.handleHotUpdate as any)({ file: themeFile, modules: [] })
    ).toEqual([modules.get(componentId), modules.get(errorId)]);
  });

  it.each([
    ['loses its styles', { changed: true }],
    ['is not transformed any more', {}],
  ])('does not update by HMR a file that %s', async (_, answer) => {
    const plugin = await createPlugin('serve');
    const module = { file: routeId, id: routeId };
    plugin.configureServer?.({
      moduleGraph: { getModuleById: () => module },
      reloadModule: jest.fn(),
    } as any);
    const dependencies = [themeFile];
    const updateTheme = () =>
      (plugin.handleHotUpdate as any)({ file: themeFile, modules: [] });

    fake.answerOnce(() => withCss('export {};', '.a{}', { dependencies }));
    await transform(plugin, routeId);
    expect(updateTheme()).toEqual([module]);

    fake.answerOnce(() => ({ ...answer, dependencies }));
    await transform(plugin, routeId);
    expect(updateTheme()).toEqual([]);
  });

  it('transforms what waits for its turn when another build ends', async () => {
    const plugin = await createPlugin('build');
    fake.answer = async (call) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      return answerWithText(call);
    };

    const results = [routeId, routeId, componentId].map((id) =>
      transform(plugin, id)
    );
    await (plugin.buildEnd as any)();

    expect((await Promise.all(results)).map(cssIdOf)).toEqual([
      expect.stringMatching(/route\.wyw-in-js\.css$/),
      expect.stringMatching(/route\.wyw-in-js\.css$/),
      expect.stringMatching(/route\.[\da-f]{8}\.wyw-in-js\.css$/),
    ]);
  });

  it('hands the session one part of a file at a time', async () => {
    const plugin = await createPlugin('build');
    const events: string[] = [];
    fake.answer = async (call) => {
      events.push(`start ${call.file.code}`);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      events.push(`end ${call.file.code}`);
      if (call.file.code === 'page') throw new Error('broken part');
      return answerWithText(call);
    };

    const results = await Promise.allSettled([
      transform(plugin, componentId, 'page'),
      transform(plugin, errorId, 'failure'),
      transform(plugin, routeId, 'shell'),
      transform(plugin, themeFile, 'theme'),
    ]);

    expect(results.map(({ status }) => status)).toEqual([
      'rejected',
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
    expect(events.filter((event) => !event.endsWith('theme'))).toEqual([
      'start page',
      'end page',
      'start failure',
      'end failure',
      'start shell',
      'end shell',
    ]);
    expect(events.indexOf('start theme')).toBeLessThan(
      events.indexOf('end page')
    );
  });
});
