/**
 * This file contains a Vite loader for wyw-in-js.
 * It uses the transform.ts function to generate class names from source code,
 * returns transformed code without template literals and attaches generated source maps
 */

import { existsSync, readFileSync } from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';

import { createFilter, loadEnv } from 'vite';
import type {
  FilterPattern,
  ModuleNode,
  Plugin,
  ResolvedConfig,
  Rollup,
  ViteDevServer,
} from 'vite';

import { asyncResolverFactory, logger, syncResolve } from '@wyw-in-js/shared';
import type {
  HostEngine,
  HostFile,
  HostOutput,
  HostResolveRequest,
  HostSession,
  HostWarning,
  IFileReporterOptions,
  ParallelTransformsOption,
  PluginOptions,
  Preprocessor,
} from '@wyw-in-js/transform';
import {
  createFileReporter,
  createHostEngine,
  createHostSession,
  createTransformManifest,
  getFileIdx,
  stringifyTransformManifest,
} from '@wyw-in-js/transform';

import {
  findSourceOfGeneratedCss,
  findWywCssAssetFileName,
  getPartName,
  getRelativeImportPath,
  getTrackedModuleIdForChunk,
  getWywCssAssetFileNames,
  hasCssLoadStatement,
  isOutputChunkLike,
  isWindowsAbsolutePath,
  normalizeToPosix,
  prependCssLoadStatement,
} from './cssAssets.js';
import type {
  AssetFileNames,
  CssReloadTarget,
  OutputBundleLike,
  RollupOutputLike,
} from './cssAssets.js';
import { isWatchFile } from './watchFiles.js';

/** The context of the hook call a warning of a session belongs to. */
type WarnContext = Pick<Rollup.PluginContext, 'warn'>;

type Environment = 'client' | 'ssr';

// Every processor diagnostic is a warning with its location, whatever its
// severity: a diagnostic must not fail a build that passed before.
const reportWarning = (context: WarnContext, warning: HostWarning): void => {
  if (warning.source === 'pipeline') {
    context.warn(warning.message);
    return;
  }

  context.warn({
    id: warning.filename,
    loc: warning.start
      ? {
          column: warning.start.column,
          file: warning.filename,
          line: warning.start.line,
        }
      : undefined,
    message: `[wyw-in-js] ${warning.severity} [${warning.category}] ${warning.message}`,
    pluginCode: warning.category,
  });
};

// Warnings that no output carries: those of a failed call, and those that
// came after their call settled.
const onWarning = (
  warning: HostWarning,
  context: WarnContext | undefined
): void => {
  if (context) {
    reportWarning(context, warning);
  } else {
    // eslint-disable-next-line no-console
    console.warn(warning.message);
  }
};

type VitePluginOptions = {
  debug?: IFileReporterOptions | false | null | undefined;
  exclude?: FilterPattern;
  include?: FilterPattern;
  keepComments?: boolean | RegExp;
  /**
   * Run transforms in worker threads: `true` uses up to four workers, a number
   * sets the count. Function options must be defined in a wyw-in-js config file.
   */
  parallel?: ParallelTransformsOption;
  prefixer?: boolean;
  preprocessor?: Preprocessor;
  preserveCssPaths?: boolean;
  sourceMap?: boolean;
  ssrDevCss?: boolean;
  ssrDevCssPath?: string;
  transformLibraries?: boolean;
} & Partial<PluginOptions>;

export type { Plugin };

const VITE_FS_PREFIX = '/@fs/';

const safeDecodeURIComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const normalizeViteFsPath = (value: string): string => {
  const fsPath = value.slice(VITE_FS_PREFIX.length);
  return path.normalize(safeDecodeURIComponent(fsPath));
};

const isCssReloadTarget = (value: unknown): value is CssReloadTarget => {
  if (!value || typeof value !== 'object') return false;

  const reloadTarget = value as Partial<CssReloadTarget>;
  return (
    !!reloadTarget.moduleGraph &&
    typeof reloadTarget.moduleGraph.getModuleById === 'function' &&
    typeof reloadTarget.reloadModule === 'function'
  );
};

const getCssReloadTarget = (
  environment: unknown,
  server: ViteDevServer | undefined
): CssReloadTarget | null => {
  if (isCssReloadTarget(environment)) {
    return environment;
  }

  if (server?.moduleGraph) {
    return {
      moduleGraph: server.moduleGraph,
      reloadModule: (module) => server.reloadModule(module),
    };
  }

  return null;
};

type TransformContext = WarnContext & {
  addWatchFile?: (id: string) => void;
  environment?: unknown;
};

export default function wywInJS({
  debug,
  include,
  exclude,
  sourceMap,
  preserveCssPaths,
  keepComments,
  parallel,
  prefixer,
  preprocessor,
  ssrDevCss,
  ssrDevCssPath,
  transformLibraries,
  ...rest
}: VitePluginOptions = {}): Plugin {
  const supportedModuleExtensions = new Set([
    '.cjs',
    '.cts',
    '.js',
    '.jsx',
    '.mjs',
    '.mts',
    '.ts',
    '.tsx',
  ]);
  const filter = createFilter(include, exclude);
  const cssLookup: { [key: string]: string } = {};
  const cssFileLookup: { [key: string]: string } = {};
  const metadataLookup: { [key: string]: string } = {};
  const cssFilesByModuleId = new Map<string, string>();
  const pendingCssReloads = new WeakMap<
    CssReloadTarget,
    { files: Set<string>; timer?: ReturnType<typeof setTimeout> }
  >();
  let ssrDevCssVersion = 0;
  let config: ResolvedConfig;
  let devServer: ViteDevServer;
  // The values of `import.meta.env` for evaluation, by environment.
  let importMetaEnvForEval: Record<Environment, Record<string, unknown>> = {
    client: {},
    ssr: {},
  };
  // Created by `configResolved`; without it a session runs on an engine of
  // its own.
  let engine: HostEngine | undefined;
  // Opened by the first transform of their environment.
  const sessions: Record<Environment, HostSession<WarnContext> | null> = {
    client: null,
    ssr: null,
  };
  // The dependencies of each root, by its id, from its last output with CSS:
  // the roots whose CSS HMR and watch rebuilds refresh.
  const rootDependencies = new Map<string, readonly string[]>();
  // The last transform in flight of each file, by its environment and name.
  const pendingTransforms = new Map<string, Promise<unknown>>();

  const ssrDevCssEnabled = Boolean(ssrDevCss);
  const [ssrDevCssPathname, ssrDevCssQuery] = (
    ssrDevCssPath ?? '/_wyw-in-js/ssr.css'
  ).split('?', 2);
  const ssrDevCssRoute = ssrDevCssPathname.startsWith('/')
    ? ssrDevCssPathname
    : `/${ssrDevCssPathname}`;

  const getSsrDevCssHref = () => {
    const versionParam = `v=${ssrDevCssVersion}`;
    const query = ssrDevCssQuery
      ? `${ssrDevCssQuery}&${versionParam}`
      : versionParam;
    return `${ssrDevCssRoute}?${query}`;
  };

  const getSsrDevCssContents = () => {
    const entries = Object.entries(cssLookup);
    if (entries.length === 0) return '';

    const merged = entries
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, cssText]) => cssText)
      .join('\n');
    return `${merged}\n`;
  };

  const { emitter, onDone } = createFileReporter(debug ?? false);

  const isSafeAssetPath = (fileName: string) =>
    fileName !== '' &&
    fileName !== '..' &&
    !fileName.startsWith(`..${path.posix.sep}`) &&
    !path.posix.isAbsolute(fileName) &&
    !isWindowsAbsolutePath(fileName);

  const replaceModuleExtension = (filename: string, nextExtension: string) => {
    const extension = path.extname(filename);
    return supportedModuleExtensions.has(extension)
      ? `${filename.slice(0, -extension.length)}${nextExtension}`
      : `${filename}${nextExtension}`;
  };

  const toBundleRelativePath = (filename: string) => {
    const relativePath = normalizeToPosix(path.relative(config.root, filename));

    if (isSafeAssetPath(relativePath)) {
      return relativePath;
    }

    if (
      !path.isAbsolute(relativePath) &&
      !isWindowsAbsolutePath(relativePath)
    ) {
      return path.posix.join(
        '_wyw-in-js',
        'external',
        ...relativePath
          .split(path.posix.sep)
          .filter(Boolean)
          .map((segment) => (segment === '..' ? '__up__' : segment))
      );
    }

    return path.posix.join(
      '_wyw-in-js',
      'external',
      ...normalizeToPosix(path.resolve(filename))
        .split(path.posix.sep)
        .filter(Boolean)
        .map((segment) => segment.replace(/:$/, ''))
    );
  };
  const scheduleCssReload = (
    reloadTarget: CssReloadTarget,
    cssFilename: string
  ) => {
    let state = pendingCssReloads.get(reloadTarget);
    if (!state) {
      state = { files: new Set() };
      pendingCssReloads.set(reloadTarget, state);
    }
    state.files.add(cssFilename);

    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = undefined;

      const ids = Array.from(state.files);
      state.files.clear();

      const { moduleGraph } = reloadTarget;
      for (const id of ids) {
        const module = moduleGraph.getModuleById(id);
        if (module) reloadTarget.reloadModule(module);
      }
    }, 0);
  };

  const openSessions = (): HostSession<WarnContext>[] =>
    [sessions.client, sessions.ssr].filter(
      (session): session is HostSession<WarnContext> => session !== null
    );

  // Final for these sessions: a transform after it opens new ones.
  const closeSessions = async (): Promise<void> => {
    const open = openSessions();
    sessions.client = null;
    sessions.ssr = null;
    rootDependencies.clear();
    // A transform that waits for its turn has one of these sessions.
    await Promise.allSettled(pendingTransforms.values());
    await Promise.all(open.map((session) => session.close()));
  };

  /**
   * Invalidates a changed file in every open session, then the dependencies
   * of the roots it affects: an edit of a module that a dependency imports
   * for evaluation does not reach the root through the file alone. Returns
   * the affected roots that produced CSS.
   */
  const invalidateChangedFile = (file: string): string[] => {
    const open = openSessions();
    const files = new Set(
      open.flatMap((session) => session.invalidate([file]))
    );
    // Of the parts of a file, a session knows the dependencies of the last one.
    const affected = [...rootDependencies].filter(
      ([root, dependencies]) =>
        files.has(root.split('?', 1)[0]) || dependencies.includes(file)
    );

    const dependencies = affected.flatMap(([, list]) => list);
    if (dependencies.length > 0) {
      open.forEach((session) => session.invalidate(dependencies));
    }

    return affected.map(([root]) => root);
  };

  type DepInfoLike = { file: string; processing?: Promise<void> };
  type DepsOptimizerLike = {
    init?: () => Promise<void>;
    isOptimizedDepFile?: (id: string) => boolean;
    metadata?: { depInfoList?: DepInfoLike[] };
    scanProcessing?: Promise<void>;
  };

  type ViteServerWithDepsOptimizer = ViteDevServer & {
    _depsOptimizer?: DepsOptimizerLike;
    depsOptimizer?: DepsOptimizerLike;
    environments?: Record<string, { depsOptimizer?: DepsOptimizerLike }>;
  };

  const isInsideCacheDir = (filename: string): boolean => {
    if (!config.cacheDir) {
      return false;
    }

    const relative = path.relative(config.cacheDir, filename);
    return (
      relative !== '' &&
      !relative.startsWith('..') &&
      !path.isAbsolute(relative)
    );
  };

  const getDepsOptimizer = (): DepsOptimizerLike | null => {
    if (!devServer) return null;

    const server = devServer as unknown as ViteServerWithDepsOptimizer;
    return (
      server.environments?.client?.depsOptimizer ??
      server.depsOptimizer ??
      server._depsOptimizer ??
      null
    );
  };

  const waitForOptimizedDep = async (filename: string): Promise<boolean> => {
    const depsOptimizer = getDepsOptimizer();
    if (!depsOptimizer?.isOptimizedDepFile?.(filename)) {
      return false;
    }

    await depsOptimizer.init?.();
    await depsOptimizer.scanProcessing;

    const info = depsOptimizer.metadata?.depInfoList?.find(
      (item) => item.file === filename
    );
    if (info?.processing) {
      await info.processing;
    }

    return true;
  };

  type ViteResolver = ReturnType<ResolvedConfig['createResolver']>;
  type ViteResolverResult = Awaited<ReturnType<ViteResolver>>;
  type ResolveFn = (
    what: string,
    importer: string
  ) => Promise<ViteResolverResult>;

  let viteResolver: ViteResolver | null = null;

  const resolveClient: ResolveFn = (what, importer) => {
    if (!viteResolver) {
      throw new Error('Vite resolver is not initialized yet');
    }

    return viteResolver(what, importer, false, false);
  };

  const resolveSsr: ResolveFn = (what, importer) => {
    if (!viteResolver) {
      throw new Error('Vite resolver is not initialized yet');
    }

    return viteResolver(what, importer, false, true);
  };

  const createAsyncResolver = asyncResolverFactory(
    async (
      resolved: ViteResolverResult,
      what: string,
      importer: string,
      stack: string[]
    ): Promise<string | null> => {
      const log = logger.extend('vite').extend(getFileIdx(importer));

      if (resolved) {
        log("resolve ✅ '%s'@'%s -> %O\n%s", what, importer, resolved);

        // Vite adds param like `?v=667939b3` to cached modules
        let resolvedId = resolved.split('?', 1)[0];

        if (resolvedId.startsWith('\0')) {
          // \0 is a special character in Rollup that tells Rollup to not include this in the bundle
          // https://rollupjs.org/guide/en/#outputexports
          return null;
        }

        if (resolvedId.startsWith(VITE_FS_PREFIX)) {
          resolvedId = normalizeViteFsPath(resolvedId);
        }

        if (resolvedId.startsWith('/@')) {
          return null;
        }

        if (!existsSync(resolvedId)) {
          // When Vite resolves to an optimized deps entry (cacheDir) it may not be written yet.
          // Wait for Vite's optimizer instead of calling optimizeDeps() manually (deprecated in Vite 7).
          try {
            await waitForOptimizedDep(resolvedId);
          } catch {
            // If optimizer failed, fall through to preserve previous behavior and surface the error.
          }

          // Vite can return an optimized deps entry (from cacheDir) before it's written to disk.
          // Manually calling optimizeDeps is deprecated in Vite 7 and can also get called many times.
          // Instead, fall back to resolving the original module path directly.
          if (!existsSync(resolvedId) && isInsideCacheDir(resolvedId)) {
            try {
              return syncResolve(what, importer, stack);
            } catch {
              // Fall through to preserve previous behavior: return resolvedId and let WyW surface the error.
            }
          }
        }

        if (!existsSync(resolvedId) && !path.isAbsolute(resolvedId)) {
          // Vite can resolve an import to a bare specifier when bundling for SSR and marking it as external.
          // In that case we still need a real file path for WyW evaluation.
          return syncResolve(what, importer, stack);
        }

        return resolvedId;
      }

      log("resolve ❌ '%s'@'%s", what, importer);

      // Vite can inject virtual ids like /@react-refresh in dev.
      if (what.startsWith('/@') || what.startsWith('\0')) {
        return null;
      }

      if (
        !what.startsWith('.') &&
        !what.startsWith('/') &&
        !path.isAbsolute(what)
      ) {
        // Keep compatibility with SSR externalization: fall back to Node resolution for bare specifiers.
        return syncResolve(what, importer, stack);
      }

      throw new Error(`Could not resolve ${what}`);
    },
    (what: Parameters<ResolveFn>[0], importer: Parameters<ResolveFn>[1]) => [
      what,
      importer,
    ]
  );

  const asyncResolvers = {
    client: createAsyncResolver(resolveClient),
    ssr: createAsyncResolver(resolveSsr),
  };

  const getSession = (env: Environment): HostSession<WarnContext> => {
    const open = sessions[env];
    if (open) return open;

    const asyncResolve = asyncResolvers[env];
    const globals = { __wyw_import_meta_env: importMetaEnvForEval[env] };
    const session = createHostSession<WarnContext>({
      bundler: {
        alias: config.resolve?.alias,
        globals,
        resolve: ({ importer, specifier, stack }: HostResolveRequest) =>
          asyncResolve(specifier, importer, [...stack]),
        root: process.cwd(),
      },
      engine,
      eventEmitter: emitter,
      onWarning,
      options: { ...rest, keepComments, prefixer, preprocessor },
    });
    sessions[env] = session;
    return session;
  };

  /**
   * Transforms the parts of one file one after another. A session knows them
   * by the same name: of two texts at once, both calls get the output of one.
   */
  const transformInTurn = (
    env: Environment,
    file: HostFile,
    part: string,
    context: WarnContext
  ): Promise<HostOutput> => {
    // Taken before the wait: a session opened after `closeSessions` would stay.
    const session = getSession(env);
    const key = `${env}:${file.filename}`;
    const run = async () => {
      try {
        return await session.transform(file, context);
      } finally {
        // A module that imports the file for evaluation needs all of it.
        if (part) session.invalidate([file.filename]);
      }
    };
    const output = pendingTransforms.get(key)?.then(run, run) ?? run();
    pendingTransforms.set(key, output);

    const forget = () => {
      if (pendingTransforms.get(key) === output) pendingTransforms.delete(key);
    };
    output.then(forget, forget);
    return output;
  };

  const transformModule = async (
    context: TransformContext,
    code: string,
    url: string,
    transformOptions?: boolean | { ssr?: boolean }
  ) => {
    const [id] = url.split('?', 1);
    // Of the blocks of a component file (`Card.vue?vue&type=script`) one has
    // the styles, and it goes by the name of the file. So does a block that
    // is a file of its own (`card.ts?vue&type=script&src=true`).
    const part =
      supportedModuleExtensions.has(path.extname(id)) &&
      !url.startsWith('?vue&', id.length)
        ? getPartName(url)
        : '';

    // Do not transform ignored and generated files
    if (
      (!transformLibraries && url.includes('node_modules')) ||
      !filter(url) ||
      id in cssLookup
    )
      return undefined;

    const log = logger.extend('vite').extend(getFileIdx(id));

    log('transform %s', id);

    const isSsr =
      typeof transformOptions === 'boolean'
        ? transformOptions
        : Boolean(transformOptions?.ssr);

    const output = await transformInTurn(
      isSsr ? 'ssr' : 'client',
      { code, filename: id },
      part,
      context
    );

    output.warnings.forEach((warning) => reportWarning(context, warning));

    const relativeId = normalizeToPosix(path.relative(config.root, id));
    const metadataFilename = replaceModuleExtension(
      id,
      `${part}.wyw-in-js.json`
    );
    const metadataRelativePath = toBundleRelativePath(metadataFilename);

    // Another block of the file (`?vue&type=style`) or its text (`?raw`) has
    // no say in the sidecar of the file.
    if (url === id) delete metadataLookup[metadataRelativePath];

    if (output.metadata) {
      const cssFile = output.css
        ? replaceModuleExtension(relativeId, `${part}.wyw-in-js.css`)
        : undefined;

      metadataLookup[metadataRelativePath] = stringifyTransformManifest(
        createTransformManifest(output.metadata, {
          cssFile,
          source: relativeId,
        })
      );
    }

    // `vite build --watch`: evaluated imports are gone from the transformed
    // code, so Rollup does not know about them. Without a watch file an edit
    // of such a dependency would keep the cached transform and its stale
    // CSS. The dev server tracks them in `handleHotUpdate` instead: there,
    // `addWatchFile` would add them to the module graph.
    if (
      config.command === 'build' &&
      typeof context.addWatchFile === 'function'
    ) {
      output.dependencies
        .filter(isWatchFile)
        .forEach((file) => context.addWatchFile?.(file));
    }

    // Without CSS metadata the file was not transformed.
    if (!output.changed) {
      cssFilesByModuleId.delete(url);
      rootDependencies.delete(url);
      return undefined;
    }

    // Transformed, without styles.
    if (output.css === null) {
      cssFilesByModuleId.delete(url);
      rootDependencies.delete(url);
      return { code: output.code, map: output.map };
    }

    const cssFilename = normalizeToPosix(
      replaceModuleExtension(id, `${part}.wyw-in-js.css`)
    );
    cssFilesByModuleId.set(url, cssFilename);

    const cssRelativePath = normalizeToPosix(
      path.relative(config.root, cssFilename)
    );

    const cssId = `/${cssRelativePath}`;

    let cssText = output.css.text;
    if (sourceMap && output.css.map) {
      const map = Buffer.from(output.css.map).toString('base64');
      cssText += `/*# sourceMappingURL=data:application/json;base64,${map}*/`;
    }

    const didCssChange = cssLookup[cssFilename] !== cssText;
    cssLookup[cssFilename] = cssText;
    cssFileLookup[cssId] = cssFilename;

    rootDependencies.set(url, output.dependencies);

    if (didCssChange) {
      const reloadTarget = getCssReloadTarget(context.environment, devServer);
      if (reloadTarget) {
        scheduleCssReload(reloadTarget, cssFilename);
      }
      if (ssrDevCssEnabled && config.command === 'serve') {
        ssrDevCssVersion += 1;
      }
    }

    return {
      code: `${output.code}\nimport ${JSON.stringify(cssFilename)};\n`,
      map: output.map,
    };
  };

  return {
    name: 'wyw-in-js',
    enforce: 'post',
    buildStart() {
      Object.keys(metadataLookup).forEach((key) => {
        delete metadataLookup[key];
      });
    },
    async buildEnd() {
      onDone(process.cwd());
      if (config.command !== 'build') return;
      // `build --watch` keeps the sessions and their caches for the next
      // build, which `watchChange` invalidates; only the eval runners stop.
      if (config.build.watch) await engine?.release();
      else await closeSessions();
    },
    async closeBundle() {
      // A dev server runs closeBundle when it closes, also in middleware mode,
      // which has no httpServer to emit 'close'. buildEnd does not do: in the
      // full-bundle dev mode of Vite 8 it runs after the first bundle.
      if (config.command !== 'serve') return;
      await closeSessions();
    },
    async closeWatcher() {
      await closeSessions();
    },
    watchChange(id: string) {
      // The dev server invalidates in `handleHotUpdate`.
      if (config.command === 'build') invalidateChangedFile(id);
    },
    configResolved(resolvedConfig: ResolvedConfig) {
      config = resolvedConfig;
      viteResolver = config.createResolver();
      // Sessions keep the facts they opened with: the next transform opens
      // new ones on the new engine.
      closeSessions();
      if (parallel && debug) {
        config.logger.warn(
          '[wyw-in-js] Transforms run on the main thread because the `debug` option is set.'
        );
      }
      engine = createHostEngine({
        onFallback: (message: string) =>
          config.logger.warn(`[wyw-in-js] ${message}`),
        workers: debug ? undefined : parallel,
      });

      if (preserveCssPaths && config.command === 'build') {
        const outputs = config.build.rollupOptions.output;
        let outputEntries: unknown[] = [];
        if (Array.isArray(outputs)) {
          outputEntries = outputs;
        } else if (outputs) {
          outputEntries = [outputs];
        }

        outputEntries.forEach((entry) => {
          if (!entry || typeof entry !== 'object') return;

          const output = entry as RollupOutputLike;
          if (!output.preserveModules) return;

          const template: AssetFileNames =
            output.assetFileNames ??
            `${config.build.assetsDir ?? 'assets'}/[name].[hash].[ext]`;

          const assetFileNames = getWywCssAssetFileNames(
            config,
            output,
            template
          );
          if (assetFileNames) output.assetFileNames = assetFileNames;
        });
      }

      const envPrefix = config.envPrefix ?? 'VITE_';
      const envDir =
        // envDir is absolute in modern Vite, but keep a fallback for older versions
        'envDir' in config && typeof config.envDir === 'string'
          ? config.envDir
          : config.root;

      const loaded = loadEnv(config.mode, envDir, envPrefix);
      const base = {
        ...loaded,
        BASE_URL: config.base,
        MODE: config.mode,
        DEV: config.command === 'serve',
        PROD: config.command === 'build',
      };

      importMetaEnvForEval = {
        client: { ...base, SSR: false },
        ssr: { ...base, SSR: true },
      };
    },
    configureServer(_server) {
      devServer = _server;
      devServer.httpServer?.once('close', () => {
        closeSessions();
      });

      if (ssrDevCssEnabled && config.command === 'serve') {
        devServer.middlewares.use(
          (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            const { url } = req;
            if (!url) {
              next();
              return;
            }

            const [pathname] = url.split('?', 1);
            if (pathname !== ssrDevCssRoute) {
              next();
              return;
            }

            const etag = `W/"${ssrDevCssVersion}"`;
            const ifNoneMatch = req.headers['if-none-match'];
            if (ifNoneMatch === etag) {
              res.statusCode = 304;
              res.end();
              return;
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('ETag', etag);
            res.end(getSsrDevCssContents());
          }
        );
      }
    },
    transformIndexHtml(html) {
      if (!ssrDevCssEnabled || config.command !== 'serve') return undefined;

      return {
        html,
        tags: [
          {
            tag: 'link',
            attrs: { rel: 'stylesheet', href: getSsrDevCssHref() },
            injectTo: 'head-prepend',
          },
        ],
      };
    },
    load(url: string, options?: { ssr?: boolean }) {
      const [rawId] = url.split('?', 1);
      const id = normalizeToPosix(rawId);
      if (id in cssLookup) return cssLookup[id];

      const generated = findSourceOfGeneratedCss(
        id,
        config.root,
        supportedModuleExtensions
      );
      if (!generated) return undefined;
      if (generated.cssFilename in cssLookup) {
        return cssLookup[generated.cssFilename];
      }

      return transformModule(
        this,
        readFileSync(generated.source, 'utf8'),
        generated.source,
        options
      ).then(() => cssLookup[generated.cssFilename]);
    },
    // Keep the query: in dev, Vite serves `<css file>?direct` as a stylesheet
    // and the bare id as a JavaScript module that injects it.
    /* eslint-disable-next-line consistent-return */
    resolveId(importeeUrl: string) {
      const [id] = importeeUrl.split('?', 1);
      if (cssLookup[id]) return importeeUrl;
      const cssFilename = cssFileLookup[id];
      if (cssFilename) return cssFilename + importeeUrl.slice(id.length);

      const generated = findSourceOfGeneratedCss(
        id,
        config.root,
        supportedModuleExtensions
      );
      if (generated) {
        return generated.cssFilename + importeeUrl.slice(id.length);
      }
      return undefined;
    },
    handleHotUpdate(ctx) {
      // it's module, so just transform it
      if (ctx.modules.length) return ctx.modules;

      return invalidateChangedFile(ctx.file)
        .map((id) => devServer.moduleGraph.getModuleById(id))
        .filter((m): m is ModuleNode => !!m);
    },
    generateBundle(outputOptions, bundle) {
      Object.entries(metadataLookup).forEach(([fileName, source]) => {
        this.emitFile({
          fileName,
          source,
          type: 'asset',
        });
      });

      if (config.command !== 'build') return;
      if (!outputOptions.preserveModules) return;
      if (config.build.cssCodeSplit === false) return;

      Object.values(bundle as OutputBundleLike).forEach((item) => {
        if (!isOutputChunkLike(item)) {
          return;
        }

        const chunk = item;

        const moduleId = getTrackedModuleIdForChunk(chunk, cssFilesByModuleId);
        if (!moduleId) {
          return;
        }

        const cssFilename = cssFilesByModuleId.get(moduleId);
        if (!cssFilename) {
          return;
        }

        const emittedCssFileName = findWywCssAssetFileName(
          bundle as OutputBundleLike,
          cssFilename,
          config.root
        );
        if (!emittedCssFileName) {
          return;
        }

        const relativeCssImport = getRelativeImportPath(
          chunk.fileName,
          emittedCssFileName
        );
        if (
          hasCssLoadStatement(
            chunk.code,
            relativeCssImport,
            outputOptions.format
          )
        ) {
          return;
        }

        chunk.code = prependCssLoadStatement(
          chunk.code,
          relativeCssImport,
          outputOptions.format
        );
      });
    },
    transform(
      code: string,
      url: string,
      transformOptions?: boolean | { ssr?: boolean }
    ) {
      return transformModule(this, code, url, transformOptions);
    },
  };
}
