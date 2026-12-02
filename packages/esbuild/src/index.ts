/**
 * This file contains an esbuild loader for wyw-in-js.
 * It uses the transform.ts function to generate class names from source code,
 * returns transformed code without template literals and attaches generated source maps
 */

import { readFileSync } from 'fs';
import { dirname, isAbsolute, join, parse, posix } from 'path';

import type { Plugin, TransformOptions, Loader } from 'esbuild';
import { transformSync as esbuildTransformSync } from 'esbuild';
import {
  transformSync as oxcTransformSync,
  type TransformOptions as OxcTransformOptions,
} from 'oxc-transform';

import type {
  HostSession,
  HostWarning,
  ParallelTransformsOption,
  PluginOptions,
  Preprocessor,
  IFileReporterOptions,
} from '@wyw-in-js/transform';
import {
  createHostEngine,
  createHostSession,
  slugify,
  createFileReporter,
  loadWywOptions,
} from '@wyw-in-js/transform';
import { asyncResolverFactory } from '@wyw-in-js/shared';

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

const printWarning = (warning: HostWarning): void => {
  // eslint-disable-next-line no-console
  console.warn(formatWarning(warning));
};

type EsbuildPluginOptions = {
  debug?: IFileReporterOptions | false | null | undefined;
  esbuildOptions?: TransformOptions;
  filter?: RegExp | string;
  keepComments?: boolean | RegExp;
  oxcTransform?: boolean;
  /**
   * Run transforms in worker threads: `true` uses up to four workers, a number
   * sets the count. Function options must be defined in a wyw-in-js config file.
   */
  parallel?: ParallelTransformsOption;
  prefixer?: boolean;
  preprocessor?: Preprocessor;
  sourceMap?: boolean;
  transformLibraries?: boolean;
} & Partial<PluginOptions>;

const supportedFilterFlags = new Set(['i', 'm', 's']);

const nodeModulesRegex = /^(?:.*[\\/])?node_modules(?:[\\/].*)?$/;

// Dependencies come resolved and without `?query`.
const isWatchFile = (file: string): boolean =>
  isAbsolute(file) && !nodeModulesRegex.test(file);

export default function wywInJS({
  debug,
  sourceMap,
  keepComments,
  oxcTransform,
  parallel,
  prefixer,
  preprocessor,
  esbuildOptions,
  filter = /\.(js|jsx|ts|tsx)$/,
  transformLibraries,
  ...rest
}: EsbuildPluginOptions = {}): Plugin {
  const shouldRunOxcTransform = oxcTransform ?? false;
  const resolvedWywOptions = shouldRunOxcTransform
    ? loadWywOptions(rest)
    : null;
  const createAsyncResolver = asyncResolverFactory(
    async (
      resolved: {
        errors: unknown[];
        path: string;
      },
      token: string
    ): Promise<string> => {
      if (resolved.errors.length > 0) {
        throw new Error(`Cannot resolve ${token}`);
      }

      return resolved.path.replace(/\\/g, posix.sep);
    },
    (what, importer) => [
      what,
      {
        resolveDir: isAbsolute(importer)
          ? dirname(importer)
          : join(process.cwd(), dirname(importer)),
        kind: 'import-statement',
      },
    ]
  );
  return {
    name: 'wyw-in-js',
    setup(build) {
      let options = esbuildOptions;
      const cssLookup = new Map<string, string>();
      const cssResolveDirs = new Map<string, string>();
      const warnedFilters = new Set<string>();
      let warnedEmptyOxcOptions = false;

      const { emitter, onDone } = createFileReporter(debug ?? false);
      const onFallback = (message: string) => {
        // eslint-disable-next-line no-console
        console.warn(`[wyw-in-js] ${message}`);
      };
      if (parallel && debug) {
        onFallback(
          'Transforms run on the main thread because the `debug` option is set.'
        );
      }
      // With workers, the pool starts with the session of a build and stops
      // when it closes.
      const engine =
        parallel && !debug
          ? createHostEngine({ onFallback, workers: parallel })
          : undefined;

      const asyncResolve = createAsyncResolver(build.resolve);

      // The session, its cache and its eval runner belong to one build: each
      // rebuild starts with a new one. A build of another `setup` that shares
      // the plugin instance has a session of its own.
      let session: HostSession | null = null;
      const getSession = (): HostSession => {
        session ??= createHostSession({
          bundler: {
            alias: build.initialOptions.alias,
            resolve: ({ importer, specifier, stack }) =>
              asyncResolve(specifier, importer, [...stack]),
            root: process.cwd(),
          },
          engine,
          eventEmitter: emitter,
          onWarning: printWarning,
          options: { ...rest, keepComments, prefixer, preprocessor },
        });
        return session;
      };

      const warnOnUnsupportedFlags = (
        filterRegexp: RegExp,
        removedFlags: string,
        sanitizedFlags: string
      ) => {
        const key = `${filterRegexp.source}/${filterRegexp.flags}`;
        if (warnedFilters.has(key)) {
          return;
        }
        warnedFilters.add(key);
        const nextFlags = sanitizedFlags || 'none';
        // eslint-disable-next-line no-console
        console.warn(
          `[wyw-in-js] Ignoring unsupported RegExp flags "${removedFlags}" ` +
            `in esbuild filter /${filterRegexp.source}/${filterRegexp.flags}. ` +
            `Using flags "${nextFlags}".`
        );
      };

      const sanitizeFilter = (filterRegexp: RegExp): RegExp => {
        const { flags } = filterRegexp;
        const sanitizedFlags = flags
          .split('')
          .filter((flag) => supportedFilterFlags.has(flag))
          .join('');
        if (sanitizedFlags === flags) {
          return filterRegexp;
        }
        const removedFlags = flags
          .split('')
          .filter((flag) => !supportedFilterFlags.has(flag))
          .join('');
        warnOnUnsupportedFlags(filterRegexp, removedFlags, sanitizedFlags);
        return new RegExp(filterRegexp.source, sanitizedFlags);
      };

      const getOxcLang = (loader: Loader): OxcTransformOptions['lang'] => {
        if (loader === 'tsx') return 'tsx';
        if (loader === 'ts') return 'ts';
        if (loader === 'jsx') return 'jsx';
        return 'js';
      };

      build.onEnd(async () => {
        onDone(process.cwd());
        const ending = session;
        session = null;
        await ending?.close();
      });

      build.onResolve({ filter: /\.wyw\.css$/ }, (args) => {
        return {
          namespace: 'wyw-in-js',
          path: args.path,
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'wyw-in-js' }, (args) => {
        return {
          contents: cssLookup.get(args.path),
          loader: 'css',
          resolveDir: cssResolveDirs.get(args.path),
        };
      });

      const filterRegexp =
        typeof filter === 'string'
          ? new RegExp(filter)
          : sanitizeFilter(filter);

      build.onLoad({ filter: filterRegexp }, async (args) => {
        const rawCode = readFileSync(args.path, 'utf8');
        const { ext, name: filename } = parse(args.path);
        const loader = ext.replace(/^\./, '') as Loader;

        if (!transformLibraries && nodeModulesRegex.test(args.path)) {
          return {
            loader,
            contents: rawCode,
          };
        }

        if (!options) {
          options = {};
          if ('jsx' in build.initialOptions) {
            options.jsx = build.initialOptions.jsx;
          }
          if ('jsxFactory' in build.initialOptions) {
            options.jsxFactory = build.initialOptions.jsxFactory;
          }
          if ('jsxFragment' in build.initialOptions) {
            options.jsxFragment = build.initialOptions.jsxFragment;
          }
          if ('jsxImportSource' in build.initialOptions) {
            options.jsxImportSource = build.initialOptions.jsxImportSource;
          }
          if ('jsxDev' in build.initialOptions) {
            options.jsxDev = build.initialOptions.jsxDev;
          }
          if ('jsxSideEffects' in build.initialOptions) {
            options.jsxSideEffects = build.initialOptions.jsxSideEffects;
          }
        }

        let codeForEsbuild = rawCode;
        if (shouldRunOxcTransform) {
          if (!resolvedWywOptions) {
            throw new Error(
              '[wyw-in-js] Internal error: oxcTransform is enabled but WyW options are not initialized'
            );
          }

          const transformOptions = resolvedWywOptions.oxcOptions.transform as
            | OxcTransformOptions
            | undefined;
          if (!transformOptions || !Object.keys(transformOptions).length) {
            if (!warnedEmptyOxcOptions) {
              warnedEmptyOxcOptions = true;
              // eslint-disable-next-line no-console
              console.warn(
                '[wyw-in-js] oxcTransform is enabled but oxcOptions.transform is empty; skipping Oxc transform.'
              );
            }
          } else {
            let oxcResult;
            try {
              oxcResult = oxcTransformSync(args.path, codeForEsbuild, {
                cwd: process.cwd(),
                lang: getOxcLang(loader),
                sourceType: 'module',
                sourcemap: sourceMap,
                ...transformOptions,
              });
            } catch (e) {
              const message = e instanceof Error ? e.message : String(e);
              throw new Error(
                `[wyw-in-js] Oxc transform failed for ${args.path}: ${message}`
              );
            }

            if (oxcResult.errors.length > 0) {
              const details = oxcResult.errors
                .map((error) =>
                  error.codeframe
                    ? `${error.message}\n${error.codeframe}`
                    : error.message
                )
                .join('\n');
              throw new Error(
                `[wyw-in-js] Oxc transform failed for ${args.path}: ${details}`
              );
            }

            codeForEsbuild = oxcResult.code;

            if (sourceMap && oxcResult.map) {
              const oxcMap = Buffer.from(
                JSON.stringify(oxcResult.map)
              ).toString('base64');
              codeForEsbuild += `/*# sourceMappingURL=data:application/json;base64,${oxcMap}*/`;
            }
          }
        }

        const transformed = esbuildTransformSync(codeForEsbuild, {
          ...options,
          sourcefile: args.path,
          sourcemap: sourceMap,
          loader,
        });
        let { code } = transformed;

        if (sourceMap) {
          const esbuildMap = Buffer.from(transformed.map).toString('base64');
          code += `/*# sourceMappingURL=data:application/json;base64,${esbuildMap}*/`;
        }

        const output = await getSession().transform(
          { code, filename: args.path },
          undefined
        );

        // Every processor diagnostic is a warning, whatever its severity,
        // as in the other integrations: a diagnostic must not fail a build
        // that passed before.
        output.warnings.forEach(printWarning);

        const resolveDir = dirname(args.path);

        // Without CSS metadata esbuild gets its own output back.
        if (!output.changed) {
          return {
            contents: code,
            loader,
            resolveDir,
          };
        }

        // Evaluated imports are gone from the transformed code, so esbuild
        // does not know about them. Without a watch file an edit of such a
        // dependency would not trigger a rebuild in watch mode.
        const watchFiles = output.dependencies.filter(isWatchFile);
        const watched = watchFiles.length > 0 ? { watchFiles } : {};
        const wywMap =
          sourceMap && output.map
            ? `/*# sourceMappingURL=data:application/json;base64,${Buffer.from(
                JSON.stringify(output.map)
              ).toString('base64')}*/`
            : '';

        if (output.css === null) {
          return {
            contents: `${output.code}${wywMap}`,
            loader,
            resolveDir,
            ...watched,
          };
        }

        let cssText = output.css.text;

        const slug = slugify(cssText);
        const cssFilename = `${filename}_${slug}.wyw.css`;

        let contents = `import ${JSON.stringify(cssFilename)}; ${output.code}`;

        if (sourceMap && output.css.map) {
          const map = Buffer.from(output.css.map).toString('base64');
          cssText += `/*# sourceMappingURL=data:application/json;base64,${map}*/`;
          contents += wywMap;
        }

        cssLookup.set(cssFilename, cssText);
        cssResolveDirs.set(cssFilename, resolveDir);

        return {
          contents,
          loader,
          resolveDir,
          ...watched,
        };
      });
    },
  };
}
