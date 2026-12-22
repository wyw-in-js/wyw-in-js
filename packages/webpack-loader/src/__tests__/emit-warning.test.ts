import * as actualShared from '@wyw-in-js/shared';
import * as actualTransform from '@wyw-in-js/transform';

const transformMock = jest.fn();

// Keep the real pure helpers (request parsing, source map normalisation, CSS
// protocol constants) and stub only what the test controls.
const realShared = { ...actualShared };
const { getWywConfigDependencies } = actualTransform;

jest.mock('@wyw-in-js/shared', () => ({
  __esModule: true,
  ...realShared,
  logger: jest.fn(),
  mergeOxcResolverAlias: (oxcOptions: any) => oxcOptions,
  toNativeResolverAlias: jest.fn(() => ({})),
}));

jest.mock('@wyw-in-js/transform', () => ({
  __esModule: true,
  createParallelTransforms: () => null,
  createFileReporter: () => ({
    emitter: { single: jest.fn() },
    onDone: jest.fn(),
  }),
  TransformCacheCollection: function TransformCacheCollection() {},
  transform: (...args: unknown[]) => transformMock(...args),
  disposeEvalBroker: jest.fn(),
  getWywConfigDependencies,
}));

describe('webpack-loader emitWarning', () => {
  beforeEach(() => {
    transformMock.mockReset();
  });

  it.each([
    { withDiagnostics: false, cssText: undefined },
    { withDiagnostics: true, cssText: undefined },
    { withDiagnostics: true, cssText: '.test { color: red; }' },
  ])(
    'forwards warnings and processor diagnostics without duplicate stacks: %j',
    async ({ withDiagnostics, cssText }) => {
      const { default: webpackLoader } = await import('../index');
      const emitWarning = jest.fn();
      const emitError = jest.fn();

      transformMock.mockImplementation(
        async (services: { emitWarning: (msg: string) => void }) => {
          services.emitWarning('[wyw-eval-runner] defsFromColors: 5.312ms');
          return {
            code: 'module.exports = 1;',
            sourceMap: null,
            cssText,
            cssSourceMapText: '',
            dependencies: [],
            ...(withDiagnostics
              ? {
                  diagnostics: [
                    {
                      category: 'test-warning',
                      severity: 'warning',
                      message: 'A processor warning',
                      filename: '/abs/test.tsx',
                      className: 'test',
                      displayName: 'test',
                      start: { line: 2, column: 4 },
                      end: { line: 2, column: 12 },
                    },
                    {
                      category: 'test-error',
                      severity: 'error',
                      message: 'A processor error',
                      filename: '/abs/dependency.ts',
                      className: 'dependency',
                      displayName: 'dependency',
                      start: null,
                      end: null,
                    },
                  ],
                }
              : {}),
          };
        }
      );

      await new Promise<void>((resolve, reject) => {
        webpackLoader.call(
          {
            hot: false,
            addDependency: jest.fn(),
            async: jest.fn(),
            callback: (err: Error | null) => {
              if (err) {
                reject(err);
                return;
              }
              resolve();
            },
            context: process.cwd(),
            emitWarning,
            emitError,
            getDependencies: () => [],
            getOptions: () => ({}),
            getResolve: () =>
              jest.fn(
                (
                  _ctx: string,
                  _token: string,
                  cb: (err: unknown, res: unknown) => void
                ) => cb(null, null)
              ),
            resourcePath: '/abs/test.tsx',
            rootContext: process.cwd(),
            utils: {
              contextify: (_ctx: string, request: string) => request,
            },
          } as never,
          'module.exports = 1;',
          null
        );
      });

      expect(emitWarning).toHaveBeenCalledTimes(withDiagnostics ? 3 : 1);
      expect(emitError).not.toHaveBeenCalled();
      const warning = emitWarning.mock.calls[0][0];

      expect(warning).toBeInstanceOf(Error);
      expect(warning.message).toBe('[wyw-eval-runner] defsFromColors: 5.312ms');
      // stack is deleted so ModuleWarning.details stays undefined —
      // webpack won't render the message a second time as "Error: <msg>"
      expect(warning.stack).toBeUndefined();
      if (withDiagnostics) {
        expect(emitWarning.mock.calls[1][0]).toBeInstanceOf(Error);
        expect(emitWarning.mock.calls[1][0].message).toBe(
          '[wyw-in-js] warning [test-warning] A processor warning\n' +
            '  at /abs/test.tsx:2:5 (test)'
        );
        expect(emitWarning.mock.calls[1][0].stack).toBeUndefined();
        expect(emitWarning.mock.calls[2][0]).toBeInstanceOf(Error);
        expect(emitWarning.mock.calls[2][0].message).toBe(
          '[wyw-in-js] error [test-error] A processor error\n' +
            '  at /abs/dependency.ts (dependency)'
        );
        expect(emitWarning.mock.calls[2][0].stack).toBeUndefined();
      }
    }
  );

  it('drops stale loader callbacks and routes cached services to the current compilation', async () => {
    const { default: webpackLoader } = await import('../index');
    const createHook = () => {
      const handlers: Array<() => void> = [];
      return {
        call: () => handlers.forEach((handler) => handler()),
        tap: (_name: string, handler: () => void) => handlers.push(handler),
      };
    };
    const compiler = {
      hooks: {
        done: createHook(),
        failed: createHook(),
        shutdown: createHook(),
        watchClose: createHook(),
      },
    };
    const cachedEmitWarnings: Array<(message: string) => void> = [];

    transformMock.mockImplementation(
      async (services: { emitWarning: (message: string) => void }) => {
        cachedEmitWarnings.push(services.emitWarning);
        return {
          code: 'module.exports = 1;',
          sourceMap: null,
          cssText: null,
          cssSourceMapText: '',
          dependencies: [],
        };
      }
    );

    const runLoader = (emitWarning: jest.Mock) =>
      new Promise<void>((resolve, reject) => {
        webpackLoader.call(
          {
            _compiler: compiler,
            hot: false,
            addDependency: jest.fn(),
            async: jest.fn(),
            callback: (err: Error | null) => (err ? reject(err) : resolve()),
            context: process.cwd(),
            emitWarning,
            getDependencies: () => [],
            getOptions: () => ({}),
            getResolve: () =>
              jest.fn(
                (
                  _ctx: string,
                  _token: string,
                  cb: (err: unknown, res: unknown) => void
                ) => cb(null, null)
              ),
            resourcePath: '/abs/test.tsx',
            rootContext: process.cwd(),
            utils: {
              contextify: (_ctx: string, request: string) => request,
            },
          } as never,
          'module.exports = 1;',
          null
        );
      });

    const firstEmitWarning = jest.fn();
    await runLoader(firstEmitWarning);
    compiler.hooks.done.call();

    cachedEmitWarnings[0]('stale');
    expect(firstEmitWarning).not.toHaveBeenCalled();

    const secondEmitWarning = jest.fn();
    await runLoader(secondEmitWarning);
    cachedEmitWarnings[0]('current');

    expect(firstEmitWarning).not.toHaveBeenCalled();
    expect(secondEmitWarning).toHaveBeenCalledTimes(1);
    expect(secondEmitWarning.mock.calls[0][0].message).toBe('current');
  });
});
