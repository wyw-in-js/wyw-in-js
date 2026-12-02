/**
 * This file contains a Rollup loader for wyw-in-js.
 * It uses the transform.ts function to generate class names from source code,
 * returns transformed code without template literals and attaches generated source maps
 */

import path from 'path';

import { createFilter } from '@rollup/pluginutils';
import type { Plugin, PluginContext, ResolvedId } from 'rollup';

import {
  asyncResolverFactory,
  logger,
  slugify,
  stripQueryAndHash,
  syncResolve,
} from '@wyw-in-js/shared';
import type {
  HostLoadRequest,
  HostOutput,
  HostResolveRequest,
  HostSession,
  HostWarning,
  PluginOptions,
  Preprocessor,
} from '@wyw-in-js/transform';
import { createHostSession, getFileIdx } from '@wyw-in-js/transform';

// The text of a warning: a processor diagnostic as the CLI prints it.
const formatWarning = (warning: HostWarning): string => {
  if (warning.source === 'pipeline') return warning.message;

  const location = warning.start
    ? `${warning.filename}:${warning.start.line}:${warning.start.column + 1}`
    : warning.filename;

  return [
    `[wyw-in-js] ${warning.severity} [${warning.category}] ${warning.message}`,
    `  at ${location} (${warning.displayName})`,
  ].join('\n');
};

type RollupCssFilenameContext = {
  cssText: string;
  defaultFilename: string;
  id: string;
  slug: string;
};

type RollupPluginOptions = {
  cssFilename?: (context: RollupCssFilenameContext) => string;
  exclude?: string | string[];
  include?: string | string[];
  keepComments?: boolean | RegExp;
  prefixer?: boolean;
  preprocessor?: Preprocessor;
  serializeTransform?: boolean;
  sourceMap?: boolean;
} & Partial<PluginOptions>;

type GraphSession = {
  /**
   * The ids, without `?query`, that this session transformed into changed
   * code. Rollup gives that code to `this.load`, and the session must not
   * take it for the source of the module. It goes with the session: a new
   * session of the graph knows none of these modules.
   */
  changedIds: Set<string>;
  session: HostSession<PluginContext>;
};

type RollupGraphState = {
  cssLookup: Record<string, string>;
  dependencyLoadDepth: Map<string, number>;
  load: PluginContext['load'];
  queuedTransforms: Map<string, Set<QueuedTransform>>;
  resolve: PluginContext['resolve'];
  /** Opened by the first transform of the graph, closed with the graph. */
  session: GraphSession | null;
  transformQueue: Promise<void>;
};

type QueuedTransform = {
  promote: () => void;
};

const cssCachePrefix = 'wyw-in-js:css:';
const nodeModulesPattern = /[\\/]node_modules[\\/]/;

// Rollup ids may carry a `?query`. A `#` stays: it can be part of a real path.
const toRollupId = (id: string): string => id.split('?', 1)[0];

// Dependencies come resolved and without `?query`.
const isWatchFile = (file: string): boolean =>
  !file.startsWith('\0') &&
  path.isAbsolute(file) &&
  !nodeModulesPattern.test(file);

export default function wywInJS({
  cssFilename,
  exclude,
  include,
  keepComments,
  prefixer,
  preprocessor,
  serializeTransform = true,
  sourceMap,
  ...rest
}: RollupPluginOptions = {}): Plugin {
  let cacheKey = 'wyw-in-js:0';
  let isCacheKeyVisible = true;
  const filter = createFilter(include, exclude);
  const graphStates = new WeakMap<object, RollupGraphState>();
  const fallbackCssByGraph = new WeakMap<object, Record<string, string>>();
  let publicPlugin: Plugin;

  // Rollup shallow-copies PluginContext for hooks, but preserves its resolve
  // function within one graph/watch lifecycle. The cache facade is not a safe
  // identity: Rollup may replace it when duplicate plugin names disable cache.
  const getGraphIdentity = (ctx: PluginContext): object => ctx.resolve;

  const getFallbackCss = (ctx: PluginContext): Record<string, string> => {
    const graphIdentity = getGraphIdentity(ctx);
    const existing = fallbackCssByGraph.get(graphIdentity);
    if (existing) return existing;

    const created = Object.create(null) as Record<string, string>;
    fallbackCssByGraph.set(graphIdentity, created);
    return created;
  };

  const readRollupCache = (
    ctx: PluginContext,
    id: string
  ): string | undefined => {
    try {
      const cached = ctx.cache?.get(`${cssCachePrefix}${id}`);
      return typeof cached === 'string' ? cached : undefined;
    } catch {
      // Rollup disables custom cache access for duplicate plugin names. The
      // graph-local fallback keeps that supported configuration functional.
      return undefined;
    }
  };

  const hasRollupCache = (ctx: PluginContext, id: string): boolean => {
    try {
      return Boolean(ctx.cache?.has(`${cssCachePrefix}${id}`));
    } catch {
      return false;
    }
  };

  const writeRollupCache = (
    ctx: PluginContext,
    id: string,
    cssText: string
  ): void => {
    try {
      ctx.cache?.set(`${cssCachePrefix}${id}`, cssText);
    } catch {
      // See readRollupCache: the closure fallback is authoritative when the
      // Rollup cache is unavailable for this plugin instance.
    }
  };

  const createGraphState = (ctx: PluginContext): RollupGraphState => ({
    cssLookup: Object.create(null) as Record<string, string>,
    dependencyLoadDepth: new Map(),
    load: ctx.load,
    queuedTransforms: new Map(),
    resolve: ctx.resolve,
    session: null,
    transformQueue: Promise.resolve(),
  });

  // A transform that comes after the close opens a new session.
  const closeSession = (state: RollupGraphState): Promise<void> => {
    const graphSession = state.session;
    // eslint-disable-next-line no-param-reassign
    state.session = null;
    return graphSession ? graphSession.session.close() : Promise.resolve();
  };

  const disposeGraphState = (ctx: PluginContext): Promise<void> => {
    const graphIdentity = getGraphIdentity(ctx);
    const state = graphStates.get(graphIdentity);
    if (!state) return Promise.resolve();

    graphStates.delete(graphIdentity);
    return closeSession(state);
  };

  const startGraph = (
    ctx: PluginContext
  ): { closing: Promise<void>; state: RollupGraphState } => {
    const closing = disposeGraphState(ctx);
    const state = createGraphState(ctx);
    graphStates.set(getGraphIdentity(ctx), state);
    return { closing, state };
  };

  const getGraphState = (ctx: PluginContext): RollupGraphState => {
    const current = graphStates.get(getGraphIdentity(ctx));
    if (
      current &&
      current.resolve === ctx.resolve &&
      current.load === ctx.load
    ) {
      return current;
    }

    const { closing, state } = startGraph(ctx);
    closing.catch((error: unknown) => {
      ctx.warn(`[wyw-in-js] Failed to close the previous session: ${error}`);
    });
    return state;
  };

  const getCss = (ctx: PluginContext, id: string): string | undefined => {
    const local = graphStates.get(getGraphIdentity(ctx))?.cssLookup[id];
    if (local !== undefined) return local;

    return readRollupCache(ctx, id) ?? getFallbackCss(ctx)[id];
  };

  const hasCss = (ctx: PluginContext, id: string): boolean =>
    graphStates.get(getGraphIdentity(ctx))?.cssLookup[id] !== undefined ||
    hasRollupCache(ctx, id) ||
    getFallbackCss(ctx)[id] !== undefined;

  type ResolveFn = PluginContext['resolve'];

  const boundResolveCache = new WeakMap<
    PluginContext,
    { boundResolve: ResolveFn; sourceResolve: ResolveFn }
  >();

  const getBoundResolve = (ctx: PluginContext): ResolveFn => {
    const cached = boundResolveCache.get(ctx);
    if (cached && cached.sourceResolve === ctx.resolve) {
      return cached.boundResolve;
    }

    const boundResolve: ResolveFn = ctx.resolve.bind(ctx);
    boundResolveCache.set(ctx, { sourceResolve: ctx.resolve, boundResolve });
    return boundResolve;
  };

  const beginDependencyLoad = (state: RollupGraphState, id: string): void => {
    const normalized = stripQueryAndHash(id);
    state.dependencyLoadDepth.set(
      normalized,
      (state.dependencyLoadDepth.get(normalized) ?? 0) + 1
    );

    state.queuedTransforms
      .get(normalized)
      ?.forEach((queuedTransform) => queuedTransform.promote());
  };

  const endDependencyLoad = (state: RollupGraphState, id: string): void => {
    const normalized = stripQueryAndHash(id);
    const depth = state.dependencyLoadDepth.get(normalized) ?? 0;
    if (depth <= 1) {
      state.dependencyLoadDepth.delete(normalized);
      return;
    }

    state.dependencyLoadDepth.set(normalized, depth - 1);
  };

  const isDependencyLoad = (state: RollupGraphState, id: string): boolean =>
    state.dependencyLoadDepth.has(stripQueryAndHash(id));

  const runSerialized = async <T>(
    state: RollupGraphState,
    id: string,
    fn: () => Promise<T>
  ): Promise<T> => {
    if (!serializeTransform) {
      return fn();
    }

    const previous = state.transformQueue;
    let promote!: () => void;
    const promoted = new Promise<void>((resolve) => {
      promote = resolve;
    });
    const queuedTransform = { promote };
    const normalized = stripQueryAndHash(id);
    const queuedTransforms = state.queuedTransforms.get(normalized);
    if (queuedTransforms) {
      queuedTransforms.add(queuedTransform);
    } else {
      state.queuedTransforms.set(normalized, new Set([queuedTransform]));
    }

    const result = (async () => {
      await Promise.race([previous, promoted]);
      return fn();
    })();

    // A queued transform may be promoted when the active transform asks Rollup
    // to load it. Keep its queue slot behind the active transform so unrelated
    // top-level transforms still wait for both to finish.
    // eslint-disable-next-line no-param-reassign
    state.transformQueue = Promise.all([
      previous,
      result.then(
        () => undefined,
        () => undefined
      ),
    ]).then(() => undefined);

    try {
      return await result;
    } finally {
      const currentQueuedTransforms = state.queuedTransforms.get(normalized);
      currentQueuedTransforms?.delete(queuedTransform);
      if (currentQueuedTransforms?.size === 0) {
        state.queuedTransforms.delete(normalized);
      }
    }
  };

  const createAsyncResolver = asyncResolverFactory(
    async (resolved: ResolvedId | null, what, importer, stack) => {
      if (resolved) {
        if (resolved.external) {
          // If module is marked as external, Rollup will not resolve it,
          // so we need to resolve it ourselves with default resolver
          return syncResolve(what, importer, stack);
        }

        // Vite adds param like `?v=667939b3` to cached modules
        const resolvedId = resolved.id.split('?')[0];

        if (resolvedId.startsWith('\0')) {
          // \0 is a special character in Rollup that tells Rollup to not include this in the bundle
          // https://rollupjs.org/guide/en/#outputexports
          return null;
        }

        return resolvedId;
      }

      throw new Error(`Could not resolve ${what}`);
    },
    (what, importer) => [what, importer]
  );

  const resolveDependency = (
    { importer, specifier, stack }: HostResolveRequest,
    ctx: PluginContext
  ): Promise<string | null> =>
    createAsyncResolver(getBoundResolve(ctx))(specifier, importer, [...stack]);

  const loadDependency = async (
    state: RollupGraphState,
    changedIds: ReadonlySet<string>,
    { id }: HostLoadRequest,
    ctx: PluginContext
  ): Promise<string | undefined> => {
    beginDependencyLoad(state, id);
    try {
      const loaded = await ctx.load({ id });
      // Rollup ran the transform of this plugin on the module: its code is
      // the output of the session, not the source of the module.
      if (changedIds.has(toRollupId(id))) return undefined;

      return typeof loaded?.code === 'string' ? loaded.code : undefined;
    } finally {
      endDependencyLoad(state, id);
    }
  };

  const printWarning = (
    warning: HostWarning,
    ctx: PluginContext | undefined
  ): void => {
    const message = formatWarning(warning);
    if (ctx) {
      ctx.warn(message);
    } else {
      // eslint-disable-next-line no-console
      console.warn(message);
    }
  };

  const getSession = (
    state: RollupGraphState,
    ctx: PluginContext
  ): GraphSession => {
    if (state.session) return state.session;

    const changedIds = new Set<string>();
    const session: HostSession<PluginContext> = createHostSession({
      bundler: {
        // `this.load` was added after the oldest Rollup version supported by
        // this package. Without it, the session reads dependencies from disk.
        ...(typeof ctx.load === 'function'
          ? {
              load: (request: HostLoadRequest, context: PluginContext) =>
                loadDependency(state, changedIds, request, context),
            }
          : {}),
        resolve: resolveDependency,
        root: process.cwd(),
      },
      onWarning: printWarning,
      options: { ...rest, keepComments, prefixer, preprocessor },
    });

    // eslint-disable-next-line no-param-reassign
    state.session = { changedIds, session };
    return state.session;
  };

  const setCacheKeyFromPlugins = (configuredPlugins: readonly unknown[]) => {
    const pluginIndex = configuredPlugins.indexOf(publicPlugin);
    let occurrence = 0;
    for (let index = 0; index < pluginIndex; index += 1) {
      const configuredPlugin = configuredPlugins[index];
      if (
        configuredPlugin &&
        typeof configuredPlugin === 'object' &&
        'name' in configuredPlugin &&
        configuredPlugin.name === 'wyw-in-js'
      ) {
        occurrence += 1;
      }
    }

    cacheKey = `wyw-in-js:${occurrence}`;
    isCacheKeyVisible = true;
  };

  const flattenConfiguredPlugins = (
    configuredPlugins: unknown,
    flattened: unknown[] = []
  ): unknown[] => {
    if (Array.isArray(configuredPlugins)) {
      configuredPlugins.forEach((configuredPlugin) => {
        flattenConfiguredPlugins(configuredPlugin, flattened);
      });
    } else if (configuredPlugins) {
      flattened.push(configuredPlugins);
    }

    return flattened;
  };

  const containsPromisedPlugin = (configuredPlugins: unknown): boolean => {
    if (Array.isArray(configuredPlugins)) {
      return configuredPlugins.some(containsPromisedPlugin);
    }

    return Boolean(
      configuredPlugins &&
        typeof configuredPlugins === 'object' &&
        'then' in configuredPlugins &&
        typeof configuredPlugins.then === 'function'
    );
  };

  const flattenPromisedPlugins = async (
    configuredPlugins: unknown
  ): Promise<unknown[]> => {
    const resolved = await configuredPlugins;
    if (!Array.isArray(resolved)) return resolved ? [resolved] : [];

    const nested = await Promise.all(resolved.map(flattenPromisedPlugins));
    return nested.flat();
  };

  const plugin: Plugin = {
    get cacheKey() {
      return isCacheKeyVisible ? cacheKey : undefined;
    },
    name: 'wyw-in-js',
    options(inputOptions) {
      // Rollup reads cacheKey after the options hook while creating plugin
      // contexts. Use this plugin's stable occurrence within the configured
      // plugin list so a fresh factory instance can receive the previous
      // graph's cache without merging duplicate wyw-in-js plugin instances.
      if (containsPromisedPlugin(inputOptions.plugins)) {
        return flattenPromisedPlugins(inputOptions.plugins).then(
          (configuredPlugins) => {
            setCacheKeyFromPlugins(configuredPlugins);
            return inputOptions;
          }
        );
      }

      setCacheKeyFromPlugins(flattenConfiguredPlugins(inputOptions.plugins));
      return undefined;
    },
    async buildStart() {
      // Rollup 1.x interprets the mere presence of cacheKey during transform
      // as opting out of its automatic transform cache. The plugin context has
      // already captured the custom cache under this key by buildStart.
      if (this.meta.rollupVersion.startsWith('1.')) {
        isCacheKeyVisible = false;
      }

      await startGraph(this).closing;
    },
    async buildEnd(error) {
      const state = graphStates.get(getGraphIdentity(this));
      if (!state) return;

      if (!error) {
        // Reading or writing this.cache from transform marks that module as
        // custom-cached in Rollup. Persist CSS from the base hook context so
        // normal Rollup transform caching remains enabled across watch builds.
        Object.entries(state.cssLookup).forEach(([id, cssText]) => {
          getFallbackCss(this)[id] = cssText;
          writeRollupCache(this, id, cssText);
        });
      }

      // The graph state stays for the CSS modules of the output.
      if (error) graphStates.delete(getGraphIdentity(this));
      await closeSession(state);
    },
    async closeBundle() {
      await disposeGraphState(this);
    },
    async closeWatcher() {
      fallbackCssByGraph.delete(getGraphIdentity(this));
      await disposeGraphState(this);
    },
    load(id: string) {
      return getCss(this, id);
    },
    /* eslint-disable-next-line consistent-return */
    resolveId(importee: string) {
      if (hasCss(this, importee)) return importee;
    },
    async transform(
      code: string,
      id: string
    ): Promise<{ code: string; map: HostOutput['map'] } | undefined> {
      const state = getGraphState(this);
      const run = async () => {
        // Do not transform ignored and generated files
        if (!filter(id) || id in state.cssLookup) return;

        const log = logger.extend('rollup').extend(getFileIdx(id));

        log('init %s', id);

        const { changedIds, session } = getSession(state, this);
        const output = await session.transform({ code, filename: id }, this);

        // Every processor diagnostic is a warning, whatever its severity,
        // as in the other integrations: a diagnostic must not fail a build
        // that passed before.
        output.warnings.forEach((warning) => this.warn(formatWarning(warning)));

        // Evaluated imports are gone from the transformed code, so Rollup
        // does not know about them. Without a watch file an edit of such a
        // dependency would keep the cached transform and its stale CSS.
        // Guarded: not every supported host provides `this.addWatchFile`.
        if (typeof this.addWatchFile === 'function') {
          output.dependencies
            .filter(isWatchFile)
            .forEach((file) => this.addWatchFile(file));
        }

        // Without CSS metadata Rollup keeps its code.
        if (!output.changed) return;

        changedIds.add(toRollupId(id));

        if (output.css === null) {
          /* eslint-disable-next-line consistent-return */
          return { code: output.code, map: output.map };
        }

        let cssText = output.css.text;

        const slug = slugify(cssText);
        const defaultFilename = `${id.replace(/\.[jt]sx?$/, '')}_${slug}.css`;
        const filename =
          cssFilename?.({ cssText, defaultFilename, id, slug }) ??
          defaultFilename;

        if (sourceMap && output.css.map) {
          const map = Buffer.from(output.css.map).toString('base64');
          cssText += `/*# sourceMappingURL=data:application/json;base64,${map}*/`;
        }

        state.cssLookup[filename] = cssText;

        /* eslint-disable-next-line consistent-return */
        return {
          code: `${output.code}\nimport ${JSON.stringify(filename)};\n`,
          map: output.map,
        };
      };

      if (isDependencyLoad(state, id)) {
        return run();
      }

      return runSerialized(state, id, run);
    },
  };

  publicPlugin = new Proxy<Plugin>(plugin, {
    get(target, prop) {
      return target[prop as keyof Plugin];
    },

    getOwnPropertyDescriptor(target, prop) {
      return Object.getOwnPropertyDescriptor(target, prop as keyof Plugin);
    },
  });

  return publicPlugin;
}
