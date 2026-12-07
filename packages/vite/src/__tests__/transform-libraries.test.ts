import { createFakeHostSessions, withCss } from './transformMock';

const fake = createFakeHostSessions();
const filterMock = jest.fn();

const loadWywInJS = () => import('../index?transform-libraries-test');

const createLogger = () => {
  const log = (() => undefined) as unknown as ((...args: unknown[]) => void) & {
    extend: (...args: unknown[]) => unknown;
  };

  log.extend = () => log;
  return log;
};

jest.mock('@wyw-in-js/shared', () => ({
  __esModule: true,
  asyncResolverFactory: jest.fn(() => jest.fn()),
  logger: createLogger(),
  mergeOxcResolverAlias: (oxcOptions: any) => oxcOptions,
  syncResolve: jest.fn(),
  toNativeResolverAlias: jest.fn(() => ({})),
}));

jest.mock('vite', () =>
  require('./viteMock').createViteMock({
    createFilter: (...args: unknown[]) => filterMock(...args),
  })
);

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

const transformed = withCss('export const x = 1;', '.x{color:red;}');

describe('vite transformLibraries', () => {
  beforeEach(() => {
    fake.reset();
    fake.answer = () => transformed;
    filterMock.mockReset();
    filterMock.mockReturnValue(() => true);
  });

  it('skips node_modules by default even when filter matches', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();
    plugin.configResolved?.({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    const result = await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'export {}',
      '/node_modules/test-lib/index.js'
    );

    expect(result).toBeUndefined();
  });

  it('allows transforming node_modules when transformLibraries is true', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ transformLibraries: true });
    plugin.configResolved?.({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    const result = await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'export {}',
      '/node_modules/test-lib/index.js'
    );

    expect(result).toEqual({
      code: 'export const x = 1;\nimport "/node_modules/test-lib/index.wyw-in-js.css";\n',
      map: null,
    });
  });

  it('still respects include/exclude filter', async () => {
    filterMock.mockReturnValue(() => false);

    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ transformLibraries: true });
    plugin.configResolved?.({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    const result = await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'export {}',
      '/node_modules/test-lib/index.js'
    );

    expect(result).toBeUndefined();
  });

  it('does not transform the CSS it generated', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS();
    plugin.configResolved?.({
      root: process.cwd(),
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'export {}',
      '/project/src/button.js'
    );
    const result = await plugin.transform?.call(
      { warn: jest.fn() } as any,
      '.x{color:red;}',
      '/project/src/button.wyw-in-js.css?direct'
    );

    expect(result).toBeUndefined();
  });
});
