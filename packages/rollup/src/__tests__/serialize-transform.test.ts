import * as actualShared from '@wyw-in-js/shared';
import type { HostWarning } from '@wyw-in-js/transform';

import {
  createFakeHostSessions,
  css,
  mockTransformModule,
} from './__utils__/host-session-mock';
import type { Answer, FakeCall } from './__utils__/host-session-mock';

const fake = createFakeHostSessions();
const slugifyMock = jest.fn();

let activeTransforms = 0;
let maxActiveTransforms = 0;

const createLogger = () => {
  const log = (() => {}) as any;
  log.extend = () => log;
  return log;
};

// Keep the real pure helpers (request parsing, source map normalisation, CSS
// protocol constants) and stub only what the test controls.
const realShared = { ...actualShared };

jest.mock('@wyw-in-js/shared', () => ({
  __esModule: true,
  ...realShared,
  asyncResolverFactory:
    (onResolve: any, mapper: any) =>
    (resolveFn: any) =>
    (what: any, importer: any, stack: any) =>
      Promise.resolve(resolveFn(...mapper(what, importer, stack))).then(
        (resolved) => onResolve(resolved, what, importer, stack)
      ),
  logger: createLogger(),
  slugify: (...args: unknown[]) => slugifyMock(...args),
  syncResolve: () => null,
}));

// Loaded after the mock of the shared package, as the plugin is.
// eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
const realTransform = { ...require('@wyw-in-js/transform') };

jest.mock('@wyw-in-js/transform', () =>
  mockTransformModule(realTransform, fake)
);

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

const styled = (code: string, cssText: string) => ({
  changed: true,
  code,
  css: css(cssText),
});

const unstyled = (code: string) => ({ changed: true, code });

// Resolves and loads a dependency through the plugin, as the engine does.
const resolveDependency = (
  { context, file, input }: FakeCall,
  specifier: string
) =>
  input.bundler.resolve(
    { importer: file.filename, specifier, stack: [] },
    context
  );

const loadDependency = (
  { context, file, input }: FakeCall,
  id: string,
  specifier: string
) => input.bundler.load?.({ id, importer: file.filename, specifier }, context);

const byCode =
  (answers: Record<string, Answer>): Answer =>
  (call) =>
    answers[call.file.code](call);

// Rollup's `this.load`: a module's code after the transforms of the graph.
const loadFromRollup = () =>
  jest.fn(async ({ id }: { id: string }) => ({
    id,
    code: `rollup code of ${id}`,
  }));

const pipelineWarning = (message: string): HostWarning => ({
  filename: null,
  message,
  severity: 'warning',
  source: 'pipeline',
});

const messagesOf = (warn: jest.Mock) => warn.mock.calls.map(([text]) => text);

describe('@wyw-in-js/rollup serializeTransform', () => {
  beforeEach(() => {
    fake.reset();
    slugifyMock.mockReset();
    slugifyMock.mockReturnValue('slug');
    activeTransforms = 0;
    maxActiveTransforms = 0;

    fake.answer = async () => {
      activeTransforms += 1;
      maxActiveTransforms = Math.max(maxActiveTransforms, activeTransforms);
      await sleep(25);
      activeTransforms -= 1;
      return styled('export const x = 1;', '.a{color:red}');
    };
  });

  const createContext = (
    cacheValues = new Map<string, unknown>(),
    meta: object = { rollupVersion: '4.0.0' }
  ) =>
    ({
      cache: {
        delete: (key: string) => cacheValues.delete(key),
        get: (key: string) => cacheValues.get(key),
        has: (key: string) => cacheValues.has(key),
        set: (key: string, value: unknown) => cacheValues.set(key, value),
      },
      load: jest.fn(async () => undefined),
      meta,
      resolve: jest.fn(async (what: string) => ({ id: what, external: false })),
      warn: jest.fn(),
    }) as any;

  it('serializes concurrent transform() calls by default', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS();
    const ctx = createContext();

    await Promise.all([
      plugin.transform!.call(ctx, 'export {}', '/abs/a.ts'),
      plugin.transform!.call(ctx, 'export {}', '/abs/b.ts'),
    ]);

    expect(maxActiveTransforms).toBe(1);
  });

  it('allows opting out', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const ctx = createContext();

    await Promise.all([
      plugin.transform!.call(ctx, 'export {}', '/abs/a.ts'),
      plugin.transform!.call(ctx, 'export {}', '/abs/b.ts'),
    ]);

    expect(maxActiveTransforms).toBe(2);
  });

  it('binds Rollup plugin context when calling this.resolve', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });

    let resolvedByPlugin: unknown;
    fake.answerOnce(async (call) => {
      resolvedByPlugin = await resolveDependency(
        call,
        '@/components/Centered/Centered.ts'
      );

      return unstyled(call.file.code);
    });

    const resolveMock = jest.fn(function rollupResolve() {
      // Rollup's resolve() may rely on internal state stored on `this`.
      // If WyW calls it as an unbound function, it will throw.
      // eslint-disable-next-line no-void
      void (this as any)._resolveSkipCalls;

      return Promise.resolve({
        id: '/resolved.ts',
        external: false,
      });
    });

    await plugin.transform!.call(
      { resolve: resolveMock, warn: jest.fn(), _resolveSkipCalls: 0 } as any,
      'console.log("test")',
      '/abs/a.ts'
    );

    expect(resolvedByPlugin).toBe('/resolved.ts');
  });

  it('loads resolved dependency code through Rollup for transform dependencies', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });

    let loadedByPlugin: unknown;
    fake.answerOnce(async (call) => {
      const resolved = await resolveDependency(call, './dep');
      loadedByPlugin = await loadDependency(call, resolved!, './dep');

      return unstyled(call.file.code);
    });

    const loadMock = jest.fn(async ({ id }: { id: string }) => ({
      id,
      code: 'export const color = "red";',
    }));

    await plugin.transform!.call(
      {
        resolve: jest.fn(async () => ({
          id: '/abs/dep.ts',
          external: false,
        })),
        load: loadMock,
        warn: jest.fn(),
      } as any,
      'console.log("test")',
      '/abs/entry.ts'
    );

    expect(loadMock).toHaveBeenCalledWith({ id: '/abs/dep.ts' });
    expect(loadedByPlugin).toBe('export const color = "red";');
  });

  describe('a dependency the session changed', () => {
    // Rollup runs the plugin's transform on the first load of a module and
    // keeps the result for the graph: later loads get the same code.
    const createLoadingContext = (plugin: any) => {
      const ctx: any = {
        meta: { rollupVersion: '4.0.0' },
        resolve: jest.fn(async () => ({
          id: '/abs/dep.ts?v=1',
          external: false,
        })),
        warn: jest.fn(),
      };
      const loaded = new Map<string, Promise<unknown>>();
      ctx.load = jest.fn(({ id }: { id: string }) => {
        if (!loaded.has(id)) {
          loaded.set(
            id,
            plugin.transform
              .call(ctx, 'dependency', id)
              .then((result: { code: string } | undefined) => ({
                id,
                code: result?.code ?? 'dependency',
              }))
          );
        }

        return loaded.get(id);
      });

      return ctx;
    };

    const loadsOfEntry: unknown[] = [];
    const answers = byCode({
      async dependency() {
        return unstyled('export const color = "transformed";');
      },
      async entry(call) {
        const resolved = await resolveDependency(call, './dep');
        loadsOfEntry.push(await loadDependency(call, resolved!, './dep'));
        return unstyled('export {};');
      },
    });

    beforeEach(() => {
      loadsOfEntry.length = 0;
      fake.answer = answers;
    });

    it('is not handed back to the session as the source of the module', async () => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS({ serializeTransform: false });
      const ctx = createLoadingContext(plugin);

      await plugin.transform!.call(ctx, 'entry', '/abs/entry.ts');

      expect(ctx.load).toHaveBeenCalledWith({ id: '/abs/dep.ts' });
      expect(loadsOfEntry).toEqual([undefined]);
    });

    it('is handed to the next session of the graph as Rollup gives it', async () => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS({ serializeTransform: false });
      const ctx = createLoadingContext(plugin);

      await plugin.buildStart!.call(ctx);
      await plugin.transform!.call(ctx, 'entry', '/abs/entry.ts');
      await plugin.buildEnd!.call(ctx);
      await plugin.transform!.call(ctx, 'entry', '/abs/entry.ts');

      expect(loadsOfEntry).toEqual([
        undefined,
        'export const color = "transformed";',
      ]);
    });
  });

  it('returns undefined when Rollup load does not provide dependency code', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });

    let loadedByPlugin: unknown = 'not-called';
    fake.answerOnce(async (call) => {
      const resolved = await resolveDependency(call, './dep');
      loadedByPlugin = await loadDependency(call, resolved!, './dep');

      return unstyled(call.file.code);
    });

    const loadMock = jest.fn(async ({ id }: { id: string }) => ({ id }));

    await plugin.transform!.call(
      {
        resolve: jest.fn(async () => ({
          id: '/abs/dep.ts',
          external: false,
        })),
        load: loadMock,
        warn: jest.fn(),
      } as any,
      'console.log("test")',
      '/abs/entry.ts'
    );

    expect(loadMock).toHaveBeenCalledWith({ id: '/abs/dep.ts' });
    expect(loadedByPlugin).toBeUndefined();
  });

  it('omits dependency loading when the Rollup context has no load API', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    let offeredLoad: unknown = 'not-called';
    fake.answerOnce(async (call) => {
      offeredLoad = call.input.bundler.load;
      return unstyled(call.file.code);
    });

    await expect(
      plugin.transform!.call(
        {
          meta: { rollupVersion: '1.32.1' },
          resolve: jest.fn(async () => null),
          warn: jest.fn(),
        } as any,
        'console.log("test")',
        '/abs/entry.ts'
      )
    ).resolves.toEqual({ code: 'console.log("test")', map: null });
    // Without a loader of the bundler the session reads dependencies from disk.
    expect(offeredLoad).toBeUndefined();
  });

  it('bypasses serialization for Rollup dependency loads triggered by the parent transform', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS();
    const calls: string[] = [];
    const ctx: any = {
      resolve: jest.fn(async () => ({
        id: '/abs/dep.ts',
        external: false,
      })),
      warn: jest.fn(),
    };

    ctx.load = jest.fn(async ({ id }: { id: string }) => {
      await plugin.transform!.call(ctx, 'export const color = "red";', id);
      return {
        id,
        code: 'export const color = "red";',
      };
    });

    let loadedByEntry: unknown = 'not-called';
    fake.answerOnce(async (call) => {
      calls.push('entry:start');
      const resolved = await resolveDependency(call, './dep');
      loadedByEntry = await loadDependency(call, resolved!, './dep');
      calls.push('entry:end');

      return unstyled(call.file.code);
    });
    fake.answerOnce(async ({ file }) => {
      calls.push('dependency');

      return unstyled(file.code);
    });

    await plugin.transform!.call(ctx, 'console.log("test")', '/abs/entry.ts');

    expect(calls).toEqual(['entry:start', 'dependency', 'entry:end']);
    // The dependency was changed in the graph of its parent: the code Rollup
    // gives for it is not handed back as its source.
    expect(loadedByEntry).toBeUndefined();
  });

  it('promotes a prequeued dependency without releasing unrelated transforms', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS();
    const calls: string[] = [];
    const entryStarted = deferred();
    const startDependencyLoad = deferred();
    const dependencyFinished = deferred();
    const entryLoaded = deferred();
    const finishEntry = deferred();
    const ctx = createContext();
    let dependencyTransform!: Promise<unknown>;

    ctx.load = jest.fn(async ({ id }: { id: string }) => {
      await dependencyTransform;
      return { id, code: 'export const color = "red";' };
    });

    fake.answer = async (call) => {
      const { code } = call.file;
      if (code === 'entry') {
        calls.push('entry:start');
        entryStarted.resolve();
        await startDependencyLoad.promise;
        await loadDependency(call, '/abs/dep.ts', './dep');
        calls.push('entry:loaded');
        entryLoaded.resolve();
        await finishEntry.promise;
        calls.push('entry:end');
      } else if (code === 'dependency') {
        calls.push('dependency');
        dependencyFinished.resolve();
      } else {
        calls.push('unrelated');
      }

      return unstyled(code);
    };

    const entryTransform = plugin.transform!.call(
      ctx,
      'entry',
      '/abs/entry.ts'
    );
    await entryStarted.promise;

    dependencyTransform = Promise.resolve(
      plugin.transform!.call(ctx, 'dependency', '/abs/dep.ts')
    );
    const unrelatedTransform = plugin.transform!.call(
      ctx,
      'unrelated',
      '/abs/unrelated.ts'
    );
    startDependencyLoad.resolve();

    await expect(
      Promise.race([
        dependencyFinished.promise.then(() => 'promoted'),
        sleep(250).then(() => 'timed-out'),
      ])
    ).resolves.toBe('promoted');
    await entryLoaded.promise;
    expect(calls).toEqual(['entry:start', 'dependency', 'entry:loaded']);

    finishEntry.resolve();
    await Promise.all([
      entryTransform,
      dependencyTransform,
      unrelatedTransform,
    ]);
    expect(calls).toEqual([
      'entry:start',
      'dependency',
      'entry:loaded',
      'entry:end',
      'unrelated',
    ]);
  });

  it('keeps one session within a Rollup graph', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const graphContext = createContext();
    graphContext.load = loadFromRollup();
    // Rollup shallow-copies its base PluginContext for every transform hook,
    // and the copy warns about the module of its hook.
    const firstTransformContext = { ...graphContext, warn: jest.fn() };
    const secondTransformContext = { ...graphContext, warn: jest.fn() };
    let loadedByEntry: unknown = 'not-called';
    fake.answer = byCode({
      async dependency({ context, input }) {
        input.onWarning?.(pipelineWarning('a line of the dependency'), context);
        return unstyled('export const color = "transformed";');
      },
      async entry(call) {
        loadedByEntry = await loadDependency(call, '/abs/dep.ts', './dep');
        call.input.onWarning?.(
          pipelineWarning('a line of the entry'),
          call.context
        );
        return unstyled('export {};');
      },
    });

    await plugin.buildStart!.call(graphContext);
    await plugin.transform!.call(
      firstTransformContext,
      'dependency',
      '/abs/dep.ts'
    );
    await plugin.transform!.call(
      secondTransformContext,
      'entry',
      '/abs/entry.ts'
    );

    // The session of the graph changed the dependency in the first hook, so
    // the second does not take the code Rollup gives for it as its source.
    expect(loadedByEntry).toBeUndefined();
    expect(messagesOf(firstTransformContext.warn)).toEqual([
      'a line of the dependency',
    ]);
    expect(messagesOf(secondTransformContext.warn)).toEqual([
      'a line of the entry',
    ]);
  });

  it('isolates sessions and queues between Rollup graphs', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS();
    const sharedMeta = { rollupVersion: '4.0.0' };
    const firstContext = createContext(new Map(), sharedMeta);
    const secondContext = createContext(new Map(), sharedMeta);
    secondContext.load = loadFromRollup();

    await Promise.all([
      plugin.buildStart!.call(firstContext),
      plugin.buildStart!.call(secondContext),
    ]);
    await Promise.all([
      plugin.transform!.call(firstContext, 'export {}', '/abs/a.ts'),
      plugin.transform!.call(secondContext, 'export {}', '/abs/b.ts'),
    ]);

    expect(maxActiveTransforms).toBe(2);

    // The second graph changed only b.ts: the code Rollup gives for a.ts is
    // still its source there.
    const loadsOfEntry: unknown[] = [];
    fake.answerOnce(async (call) => {
      loadsOfEntry.push(await loadDependency(call, '/abs/a.ts', './a'));
      loadsOfEntry.push(await loadDependency(call, '/abs/b.ts', './b'));
      return unstyled(call.file.code);
    });
    await plugin.transform!.call(secondContext, 'entry', '/abs/entry.ts');

    expect(loadsOfEntry).toEqual(['rollup code of /abs/a.ts', undefined]);
  });

  it('retires graph state at closeBundle before the context is reused', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const ctx = createContext();
    ctx.load = loadFromRollup();

    await plugin.buildStart!.call(ctx);
    await plugin.transform!.call(ctx, 'export {}', '/abs/a.ts');
    await plugin.closeBundle!.call(ctx);

    let loadedAfterClose: unknown = 'not-called';
    fake.answerOnce(async (call) => {
      loadedAfterClose = await loadDependency(call, '/abs/a.ts', './a');
      return styled('export const b = 1;', '.b{color:blue}');
    });

    // A closed session rejects every call: the transform after the close runs
    // on a new one, which did not change a.ts.
    await expect(
      plugin.transform!.call(ctx, 'export {}', '/abs/b.ts')
    ).resolves.toEqual({
      code: 'export const b = 1;\nimport "/abs/b_slug.css";\n',
      map: null,
    });
    expect(loadedAfterClose).toBe('rollup code of /abs/a.ts');
  });

  it.each([
    ['1.20.0', false],
    ['1.32.1', false],
    ['2.0.0', true],
    ['3.0.0', true],
    ['4.0.0', true],
  ])(
    'keeps Rollup %s automatic transform caching compatible with plugin cache keys',
    async (rollupVersion, remainsVisible) => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS({ serializeTransform: false });
      const options = { plugins: [plugin] } as any;
      const optionsContext = { meta: { rollupVersion } } as any;

      await plugin.options!.call(optionsContext, options);
      const contextCacheKey = plugin.cacheKey;
      expect(contextCacheKey).toMatch(/^wyw-in-js:\d+$/);

      await plugin.buildStart!.call(
        createContext(new Map(), { rollupVersion })
      );
      expect(plugin.cacheKey).toBe(
        remainsVisible ? contextCacheKey : undefined
      );

      // A subsequent build must expose the same key before Rollup creates its
      // next plugin context so the persisted plugin cache can be handed off.
      await plugin.options!.call(optionsContext, options);
      expect(plugin.cacheKey).toBe(contextCacheKey);
    }
  );

  it('keeps duplicate Rollup 1.x plugin caches isolated across graph hand-off', async () => {
    const { default: wywInJS } = await import('../index');
    const firstPlugin = wywInJS({ serializeTransform: false });
    const secondPlugin = wywInJS({ serializeTransform: false });
    const rollupVersion = '1.32.1';
    const options = { plugins: [firstPlugin, secondPlugin] } as any;
    const optionsContext = { meta: { rollupVersion } } as any;

    await firstPlugin.options!.call(optionsContext, options);
    await secondPlugin.options!.call(optionsContext, options);
    const firstCacheKey = firstPlugin.cacheKey;
    const secondCacheKey = secondPlugin.cacheKey;
    expect(firstCacheKey).not.toBe(secondCacheKey);

    await Promise.all([
      firstPlugin.buildStart!.call(createContext(new Map(), { rollupVersion })),
      secondPlugin.buildStart!.call(
        createContext(new Map(), { rollupVersion })
      ),
    ]);
    expect(firstPlugin.cacheKey).toBeUndefined();
    expect(secondPlugin.cacheKey).toBeUndefined();

    const nextFirstPlugin = wywInJS({ serializeTransform: false });
    const nextSecondPlugin = wywInJS({ serializeTransform: false });
    const nextOptions = {
      plugins: [nextFirstPlugin, nextSecondPlugin],
    } as any;
    await nextFirstPlugin.options!.call(optionsContext, nextOptions);
    await nextSecondPlugin.options!.call(optionsContext, nextOptions);
    expect(nextFirstPlugin.cacheKey).toBe(firstCacheKey);
    expect(nextSecondPlugin.cacheKey).toBe(secondCacheKey);
  });

  it.each([
    ['nested', (plugins: any[]) => [[plugins[0]], [plugins[1]]]],
    [
      'promised',
      (plugins: any[]) => [Promise.resolve(plugins[0]), [plugins[1]]],
    ],
  ])(
    'isolates duplicate plugin cache keys in %s Rollup plugin options',
    async (_case, arrangePlugins) => {
      const { default: wywInJS } = await import('../index');
      const firstPlugin = wywInJS({ serializeTransform: false });
      const secondPlugin = wywInJS({ serializeTransform: false });
      const plugins = arrangePlugins([firstPlugin, secondPlugin]);
      const inputOptions = { plugins } as any;
      const optionsContext = { meta: { rollupVersion: '4.0.0' } } as any;

      await firstPlugin.options!.call(optionsContext, inputOptions);
      await secondPlugin.options!.call(optionsContext, inputOptions);

      expect(firstPlugin.cacheKey).toBe('wyw-in-js:0');
      expect(secondPlugin.cacheKey).toBe('wyw-in-js:1');
    }
  );

  it('hands cached CSS to a fresh plugin instance in the same occurrence slot', async () => {
    const { default: wywInJS } = await import('../index');
    const rollupCache = new Map<string, unknown>();
    const optionsContext = { meta: { rollupVersion: '4.0.0' } } as any;
    const firstPlugin = wywInJS({ serializeTransform: false });
    const firstOptions = { plugins: [firstPlugin] } as any;
    const firstContext = createContext(rollupCache);

    await firstPlugin.options!.call(optionsContext, firstOptions);
    const firstCacheKey = firstPlugin.cacheKey;
    await firstPlugin.buildStart!.call(firstContext);
    await firstPlugin.transform!.call(firstContext, 'export {}', '/abs/a.ts');
    await firstPlugin.buildEnd!.call(firstContext);
    await firstPlugin.closeBundle!.call(firstContext);

    const nextPlugin = wywInJS({ serializeTransform: false });
    const nextOptions = { plugins: [nextPlugin] } as any;
    const nextContext = createContext(rollupCache);
    await nextPlugin.options!.call(optionsContext, nextOptions);
    await nextPlugin.buildStart!.call(nextContext);

    expect(nextPlugin.cacheKey).toBe(firstCacheKey);
    expect(nextPlugin.resolveId!.call(nextContext, '/abs/a_slug.css')).toBe(
      '/abs/a_slug.css'
    );
    expect(nextPlugin.load!.call(nextContext, '/abs/a_slug.css')).toBe(
      '.a{color:red}'
    );
  });

  it('retains generated CSS through Rollup cache across watch graphs', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const rollupCache = new Map<string, unknown>();
    const firstContext = createContext(rollupCache);

    await plugin.buildStart!.call(firstContext);
    await plugin.transform!.call(firstContext, 'export {}', '/abs/a.ts');
    expect(rollupCache.size).toBe(0);
    await plugin.buildEnd!.call(firstContext);
    expect(rollupCache.size).toBe(1);
    await plugin.closeBundle!.call(firstContext);

    const nextContext = createContext(rollupCache);
    await plugin.buildStart!.call(nextContext);
    expect(plugin.resolveId!.call(nextContext, '/abs/a_slug.css')).toBe(
      '/abs/a_slug.css'
    );
    expect(plugin.load!.call(nextContext, '/abs/a_slug.css')).toBe(
      '.a{color:red}'
    );
  });

  it('does not publish CSS from a failed build over the last good graph', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const ctx = createContext();

    await plugin.buildStart!.call(ctx);
    await plugin.transform!.call(ctx, 'export {}', '/abs/a.ts');
    await plugin.buildEnd!.call(ctx);
    expect(plugin.load!.call(ctx, '/abs/a_slug.css')).toBe('.a{color:red}');

    fake.answerOnce(async () =>
      styled('export const x = 2;', '.a{color:blue}')
    );
    await plugin.buildStart!.call(ctx);
    await plugin.transform!.call(ctx, 'export const x = 2;', '/abs/a.ts');
    expect(plugin.load!.call(ctx, '/abs/a_slug.css')).toBe('.a{color:blue}');

    await plugin.buildEnd!.call(ctx, new Error('failed build'));
    expect(plugin.load!.call(ctx, '/abs/a_slug.css')).toBe('.a{color:red}');
  });

  it('falls back when Rollup disables cache for duplicate plugin names', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({ serializeTransform: false });
    const graphContext = createContext();
    const unavailableCache = () => ({
      delete: () => {
        throw new Error('duplicate plugin name');
      },
      get: () => {
        throw new Error('duplicate plugin name');
      },
      has: () => {
        throw new Error('duplicate plugin name');
      },
      set: () => {
        throw new Error('duplicate plugin name');
      },
    });
    const transformContext = {
      ...graphContext,
      cache: unavailableCache(),
    };
    const nextHookContext = {
      ...graphContext,
      cache: unavailableCache(),
    };

    await plugin.buildStart!.call(graphContext);
    await plugin.transform!.call(transformContext, 'export {}', '/abs/a.ts');
    await plugin.buildEnd!.call(nextHookContext);
    await plugin.closeBundle!.call(nextHookContext);
    await plugin.buildStart!.call(nextHookContext);

    expect(plugin.resolveId!.call(nextHookContext, '/abs/a_slug.css')).toBe(
      '/abs/a_slug.css'
    );
    expect(plugin.load!.call(nextHookContext, '/abs/a_slug.css')).toBe(
      '.a{color:red}'
    );
  });

  it('supports stable CSS filenames for CSS bundlers with watch caches', async () => {
    const { default: wywInJS } = await import('../index');
    const plugin = wywInJS({
      cssFilename: ({ id }) => `${id.replace(/\.[jt]sx?$/, '')}.css`,
    });
    const ctx = createContext();

    fake.answerOnce(async () => styled('export const x = 1;', '.a{color:red}'));
    fake.answerOnce(async () =>
      styled('export const x = 1;', '.a{color:blue}')
    );

    const first = await plugin.transform!.call(ctx, 'export {}', '/abs/a.ts');
    const second = await plugin.transform!.call(ctx, 'export {}', '/abs/a.ts');

    expect(first?.code).toContain('import "/abs/a.css";');
    expect(second?.code).toContain('import "/abs/a.css";');
    expect(plugin.load?.call(ctx, '/abs/a.css')).toBe('.a{color:blue}');
  });

  describe('transform result', () => {
    const sourceMap = {
      file: '/abs/a.ts',
      mappings: 'AAAA',
      names: [],
      sources: ['/abs/a.ts'],
      version: 3,
    };

    it('returns nothing when WyW did not transform the file', async () => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS();
      const ctx = createContext();

      fake.answerOnce(async () => ({ changed: false }));

      const result = await plugin.transform!.call(
        ctx,
        'export const x = 1;',
        '/abs/a.ts'
      );

      expect(result).toBeUndefined();
      expect(slugifyMock).not.toHaveBeenCalled();
    });

    it('returns transformed code and its source map when no CSS was extracted', async () => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS();
      const ctx = createContext();

      fake.answerOnce(async () => ({
        changed: true,
        code: 'const className = "c1";',
        map: sourceMap,
      }));

      const result = await plugin.transform!.call(
        ctx,
        'import { css } from "pkg";\nconst className = css``;',
        '/abs/a.ts'
      );

      expect(result).toEqual({
        code: 'const className = "c1";',
        map: sourceMap,
      });
      expect(slugifyMock).not.toHaveBeenCalled();
      expect(plugin.resolveId!.call(ctx, '/abs/a_slug.css')).toBeUndefined();
    });

    it('imports the extracted CSS from the transformed code', async () => {
      const { default: wywInJS } = await import('../index');
      const plugin = wywInJS();
      const ctx = createContext();

      fake.answerOnce(async () => ({
        changed: true,
        code: 'export const className = "c1";',
        css: css('.c1{color:red}'),
        map: sourceMap,
      }));

      const result = await plugin.transform!.call(
        ctx,
        'export const className = css`color:red`;',
        '/abs/a.ts'
      );

      expect(result).toEqual({
        code: 'export const className = "c1";\nimport "/abs/a_slug.css";\n',
        map: sourceMap,
      });
      expect(plugin.load!.call(ctx, '/abs/a_slug.css')).toBe('.c1{color:red}');
    });
  });
});
