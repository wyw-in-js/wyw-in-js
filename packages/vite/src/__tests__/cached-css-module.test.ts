import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { createFakeHostSessions, withCss } from './transformMock';
import type { FakeCall } from './transformMock';

const fake = createFakeHostSessions();

const loadWywInJS = () => import('../index?cached-css-module-test');

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

const cssText = '.foo{color:navy;}';

/**
 * A plugin in a fresh process: nothing has been transformed yet, as when
 * vitest serves a module from its cache on disk.
 */
const createPlugin = async (root: string) => {
  fake.reset();
  const calls: FakeCall[] = [];
  fake.answer = (call) => {
    calls.push(call);
    return withCss('export {}', cssText);
  };

  const { default: wywInJS } = await loadWywInJS();
  const plugin = wywInJS();

  plugin.configResolved?.({
    root,
    command: 'serve',
    createResolver: () => jest.fn().mockResolvedValue(undefined),
  } as any);

  return {
    calls,
    load: (id: string, options?: { ssr?: boolean }) =>
      plugin.load?.call({ warn: jest.fn() } as any, id, options),
    resolveId: (id: string) => plugin.resolveId?.call({} as any, id),
  };
};

const ssrOf = (call: FakeCall) =>
  (call.input.bundler?.globals?.__wyw_import_meta_env as { SSR?: boolean })
    ?.SSR;

describe('vite generated CSS of a module served from a transform cache', () => {
  let root: string;
  let cssFilename: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'wyw-vite-cached-css-'));
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src', 'button.styles.js'), 'export {}\n');
    writeFileSync(path.join(root, 'src', 'Card.vue'), '<template />\n');
    cssFilename = path
      .join(root, 'src', 'button.styles.wyw-in-js.css')
      .replace(/\\/g, '/');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    '/src/button.styles.wyw-in-js.css',
    '/src/button.styles.wyw-in-js.css?direct',
    'absolute',
  ])('resolves %s to the stylesheet of its module', async (id) => {
    const { resolveId } = await createPlugin(root);
    const query = id.includes('?') ? '?direct' : '';

    expect(resolveId(id === 'absolute' ? cssFilename : id)).toBe(
      cssFilename + query
    );
  });

  it('resolves the stylesheet of a module with an unknown extension', async () => {
    const { resolveId } = await createPlugin(root);
    const vueCss = cssFilename.replace(
      'button.styles.wyw-in-js.css',
      'Card.vue.wyw-in-js.css'
    );

    expect(resolveId('/src/Card.vue.wyw-in-js.css')).toBe(vueCss);
  });

  it('loads the CSS by transforming the module it belongs to', async () => {
    const { calls, load, resolveId } = await createPlugin(root);

    const resolved = resolveId('/src/button.styles.wyw-in-js.css') as string;
    expect(await load(resolved)).toBe(cssText);
    expect(calls.map(ssrOf)).toEqual([false]);
  });

  it('loads the CSS in the SSR session when asked for SSR', async () => {
    const { calls, load, resolveId } = await createPlugin(root);

    const resolved = resolveId('/src/button.styles.wyw-in-js.css') as string;
    expect(await load(resolved, { ssr: true })).toBe(cssText);
    expect(calls.map(ssrOf)).toEqual([true]);
  });

  it('leaves a generated CSS id without a module unresolved', async () => {
    const { load, resolveId } = await createPlugin(root);
    const missing = cssFilename.replace('button.styles', 'missing');

    expect(resolveId('/src/missing.wyw-in-js.css')).toBeUndefined();
    expect(await load(missing)).toBeUndefined();
  });
});
