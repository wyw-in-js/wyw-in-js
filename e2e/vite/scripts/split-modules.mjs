import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { build, createServer } from 'vite';

import wyw from '@wyw-in-js/vite';

const cssImport = "import { css } from '@wyw-in-js/template-tag-syntax';";

// What a route splitter makes of fixtures/split-modules/route.ts.
const parts = {
  '': [
    cssImport,
    "export const loadPage = () => import('./route.ts?part=page');",
    "export const loadFailure = () => import('./route.ts?part=failure');",
    'export const shell = css`color: teal;`;',
  ],
  '?part=page': [
    cssImport,
    "import { badge } from './badge';",
    "import { accent } from './theme';",
    'const page = css`color: ${accent};`;',
    'export default [page, badge];',
  ],
  '?part=failure': [
    cssImport,
    'const failure = css`color: crimson;`;',
    'export default failure;',
  ],
};

const splitRoute = {
  name: 'split-route',
  enforce: 'pre',
  transform(_code, id) {
    const [file, query] = id.split('?', 2);
    if (path.basename(file) !== 'route.ts') return null;
    return parts[query ? `?${query}` : ''].join('\n');
  },
};

const createFixture = async (pkgDir) => {
  const root = await fs.mkdtemp(path.join(pkgDir, '.split-modules-'));
  await fs.cp(path.join(pkgDir, 'fixtures', 'split-modules'), root, {
    recursive: true,
  });
  return root;
};

const removeFixture = (root) =>
  fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });

/** The declarations of a stylesheet, without selectors and whitespace. */
const declarations = (css) =>
  [...css.matchAll(/\{([^{}]*)\}/g)].map(([, body]) =>
    body.replace(/\s/g, '').replace(/;$/, '')
  );

export async function assertSplitModulesBuild(pkgDir) {
  const root = await createFixture(pkgDir);
  try {
    const { output } = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [splitRoute, wyw()],
      build: {
        cssMinify: false,
        minify: false,
        rollupOptions: { input: path.join(root, 'index.ts') },
        write: false,
      },
    });
    const cssOf = (text) => {
      const chunk = output.find(
        (item) => item.type === 'chunk' && item.code.includes(text)
      );
      assert(chunk, `No chunk has ${text}`);
      return [...chunk.viteMetadata.importedCss]
        .map((fileName) => output.find((item) => item.fileName === fileName))
        .flatMap((asset) => declarations(String(asset.source)));
    };

    assert.deepEqual(cssOf('const shell = '), ['color:teal']);
    assert.deepEqual(cssOf('const page = ').sort(), [
      'color:olive',
      'margin:11px',
    ]);
    assert.deepEqual(cssOf('const failure = '), ['color:crimson']);
  } finally {
    await removeFixture(root);
  }
}

export async function assertSplitModulesDev(pkgDir, pluginOptions = {}) {
  const root = await createFixture(pkgDir);
  const theme = path.join(root, 'theme.ts');
  const urls = ['/route.ts', '/route.ts?part=page', '/route.ts?part=failure'];
  const hotUpdate = Promise.withResolvers();
  const hotUpdateProbe = {
    name: 'split-modules-hot-update-probe',
    enforce: 'post',
    handleHotUpdate({ modules }) {
      setImmediate(() => hotUpdate.resolve(modules.map(({ id }) => id)));
    },
  };
  let server;

  // Requests all parts at once, as a browser does.
  const load = () =>
    Promise.all(
      urls.map(async (url) => {
        const { code } = await server.transformRequest(url);
        const [, cssUrl] = /import "([^"]*\.wyw-in-js\.css)\b/.exec(code) ?? [];
        assert(cssUrl, `${url} imports no stylesheet:\n${code}`);
        const css = await server.pluginContainer.load(path.join(root, cssUrl));
        return declarations(css.code ?? css).join();
      })
    );

  try {
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'error',
      plugins: [splitRoute, wyw(pluginOptions), hotUpdateProbe],
      server: {
        middlewareMode: true,
        watch: { ignored: ['**/*'] },
        ws: false,
      },
    });
    assert.deepEqual(await load(), [
      'color:teal',
      'color:olive',
      'color:crimson',
    ]);

    await fs.writeFile(theme, "export const accent = (() => 'navy')();\n");
    server.watcher.emit('change', theme);
    const updated = await hotUpdate.promise;
    assert(
      updated.includes(path.join(root, 'route.ts?part=page')),
      `The hot update has only ${updated}`
    );
    assert.deepEqual(await load(), [
      'color:teal',
      'color:navy',
      'color:crimson',
    ]);
  } finally {
    await server?.close();
    await removeFixture(root);
  }
}
