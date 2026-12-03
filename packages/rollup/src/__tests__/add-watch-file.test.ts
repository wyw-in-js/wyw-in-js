import * as actualTransform from '@wyw-in-js/transform';

import {
  createFakeHostSessions,
  css,
  mockTransformModule,
} from './__utils__/host-session-mock';
import type { FakeCall } from './__utils__/host-session-mock';

const fake = createFakeHostSessions();
const realTransform = { ...actualTransform };

jest.mock('@wyw-in-js/transform', () =>
  mockTransformModule(realTransform, fake)
);

// A query gives this file its own copy of the plugin, bound to the mocks above.
// eslint-disable-next-line import/no-unresolved
const loadWywInJS = () => import('../index?add-watch-file');

const createContext = (resolved: Record<string, object | null> = {}) => ({
  addWatchFile: jest.fn(),
  meta: { rollupVersion: '4.0.0' },
  resolve: jest.fn(async (what: string) => resolved[what] ?? null),
  warn: jest.fn(),
});

// Resolves the specifiers through the plugin, as the session resolves the
// dependencies the pipeline left unresolved; a miss is dropped.
const resolveThroughPlugin = async (
  { context, file, input }: FakeCall,
  specifiers: readonly string[]
): Promise<string[]> => {
  const resolved = await Promise.all(
    specifiers.map((specifier) =>
      input.bundler
        .resolve(
          { importer: file.filename, specifier, stack: [file.filename] },
          context
        )
        .catch(() => null)
    )
  );

  return resolved.filter((id): id is string => id !== null);
};

describe('@wyw-in-js/rollup addWatchFile', () => {
  beforeEach(() => {
    fake.reset();
  });

  it('registers resolved dependency files outside node_modules', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    fake.answer = async (call) => ({
      changed: true,
      code: 'export const a = "a";',
      css: css('.a{color:red}'),
      dependencies: [
        '/abs/src/theme.ts',
        '/abs/node_modules/tokens/index.js',
        ...(await resolveThroughPlugin(call, [
          './runtime',
          './virtual',
          './missing',
        ])),
        '\0virtual-dependency',
        '/abs/src/palette.ts',
        '/abs/node_modules/lib/index.js',
      ],
    });
    const ctx = createContext({
      './runtime': { id: '/abs/src/run#time.ts?v=1', external: false },
      './virtual': { id: '\0virtual', external: false },
    });

    await plugin.transform!.call(ctx as any, 'code', '/abs/src/entry.ts');

    expect(ctx.addWatchFile.mock.calls).toEqual([
      ['/abs/src/theme.ts'],
      ['/abs/src/run#time.ts'],
      ['/abs/src/palette.ts'],
    ]);
  });

  it('registers dependencies of a transform without CSS', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    fake.answer = async () => ({
      changed: true,
      code: 'export const a = "a";',
      dependencies: ['/abs/theme.ts'],
    });
    const ctx = createContext();

    await plugin.transform!.call(ctx as any, 'code', '/abs/entry.ts');

    expect(ctx.addWatchFile.mock.calls).toEqual([['/abs/theme.ts']]);
  });

  it('registers dependencies of a file left to Rollup', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    fake.answer = async () => ({ dependencies: ['/abs/theme.ts'] });
    const ctx = createContext();

    await expect(
      plugin.transform!.call(ctx as any, 'code', '/abs/entry.ts')
    ).resolves.toBeUndefined();
    expect(ctx.addWatchFile.mock.calls).toEqual([['/abs/theme.ts']]);
  });

  it('works with a Rollup that has no addWatchFile', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    fake.answer = async () => ({
      changed: true,
      code: 'export const a = "a";',
      css: css('.a{color:red}'),
      dependencies: ['/abs/theme.ts'],
    });
    const { addWatchFile, ...ctx } = createContext();

    await expect(
      plugin.transform!.call(ctx as any, 'code', '/abs/entry.ts')
    ).resolves.toMatchObject({ code: expect.any(String) });
    expect(addWatchFile).not.toHaveBeenCalled();
  });
});
