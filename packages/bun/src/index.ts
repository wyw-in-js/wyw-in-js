import { readFileSync } from 'fs';
import path from 'path';

import { createFilter } from '@rollup/pluginutils';
import type { FilterPattern } from '@rollup/pluginutils';
import type { BunPlugin, JavaScriptLoader, PluginBuilder } from 'bun';
import { resolveSync, Transpiler } from 'bun';

import { asyncResolveFallback, stripQueryAndHash } from '@wyw-in-js/shared';
import type {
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
  slugify,
} from '@wyw-in-js/transform';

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

export type BunPluginOptions = {
  debug?: IFileReporterOptions | false | null | undefined;
  exclude?: FilterPattern;
  filter?: RegExp | string;
  include?: FilterPattern;
  keepComments?: boolean | RegExp;
  nodeModules?: boolean;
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

const nodeModulesRegex = /^(?:.*[\\/])?node_modules(?:[\\/].*)?$/;

function getLoader(filename: string): JavaScriptLoader {
  const ext = path.extname(filename);
  switch (ext) {
    case '.jsx':
      return 'jsx';
    case '.ts':
    case '.mts':
    case '.cts':
      return 'ts';
    case '.tsx':
      return 'tsx';
    default:
      return 'js';
  }
}

export default function wywInJS({
  debug,
  include,
  exclude,
  filter = /\.[cm]?[jt]sx?$/,
  nodeModules = false,
  transformLibraries,
  sourceMap,
  keepComments,
  parallel,
  prefixer,
  preprocessor,
  ...rest
}: BunPluginOptions = {}): BunPlugin {
  const filterFn = createFilter(include, exclude);
  const allowNodeModules = transformLibraries ?? nodeModules;

  return {
    name: 'wyw-in-js',
    setup(build: PluginBuilder) {
      const cssLookup = new Map<string, string>();
      const emittedWarnings = new Set<string>();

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

      const transpilers = new Map<
        JavaScriptLoader,
        InstanceType<typeof Transpiler>
      >();
      const getTranspiler = (
        loader: JavaScriptLoader
      ): InstanceType<typeof Transpiler> => {
        const cached = transpilers.get(loader);
        if (cached) {
          return cached;
        }

        const created = new Transpiler({ loader, autoImportJSX: true });
        transpilers.set(loader, created);
        return created;
      };

      const asyncResolve = async (
        what: string,
        importer: string,
        stack: string[]
      ): Promise<string | null> => {
        const specifier = stripQueryAndHash(what);
        const suffix = what.slice(specifier.length);
        try {
          return (await asyncResolveFallback(specifier, importer, stack))
            .replace(/\\/g, path.posix.sep)
            .concat(suffix);
        } catch {
          return resolveSync(specifier, importer)
            .replace(/\\/g, path.posix.sep)
            .concat(suffix);
        }
      };

      const emitWarning = (message: string) => {
        const match = message.match(/\nconfig key: (.+)\n/);
        const key = match?.[1] ?? message;
        if (emittedWarnings.has(key)) {
          return;
        }

        emittedWarnings.add(key);
        // eslint-disable-next-line no-console
        console.warn(message);
      };

      // Every processor diagnostic is a warning, whatever its severity, as in
      // the other integrations: a diagnostic must not fail a build that
      // passed before. Warnings of the pipeline are printed once per key.
      const printWarning = (warning: HostWarning) => {
        if (warning.source === 'pipeline') {
          emitWarning(warning.message);
        } else {
          // eslint-disable-next-line no-console
          console.warn(formatWarning(warning));
        }
      };

      // The session, its cache and its eval runner belong to this build:
      // `onEnd` closes them. Another build with the same plugin instance runs
      // its own `setup` and has a session of its own. With workers, the pool
      // starts with the session and stops when it closes.
      const session = createHostSession({
        bundler: {
          resolve: ({ importer, specifier, stack }) =>
            asyncResolve(specifier, importer, [...stack]),
          root: process.cwd(),
        },
        engine:
          parallel && !debug
            ? createHostEngine({ onFallback, workers: parallel })
            : undefined,
        eventEmitter: emitter,
        onWarning: printWarning,
        options: { ...rest, keepComments, prefixer, preprocessor },
      });

      build.onEnd(async () => {
        onDone(process.cwd());
        await session.close();
      });

      build.onResolve({ filter: /\.wyw\.css$/ }, (args) => ({
        namespace: 'wyw-in-js',
        path: args.path,
      }));

      build.onLoad({ filter: /.*/, namespace: 'wyw-in-js' }, async (args) => {
        const contents = cssLookup.get(args.path);
        if (typeof contents === 'undefined') {
          return undefined;
        }

        return {
          contents,
          loader: 'css',
        };
      });

      const filterRegexp =
        typeof filter === 'string' ? new RegExp(filter) : filter;

      build.onLoad({ filter: filterRegexp }, async (args) => {
        if (!filterFn(args.path)) {
          return undefined;
        }

        if (!allowNodeModules && nodeModulesRegex.test(args.path)) {
          return undefined;
        }

        const rawCode = readFileSync(args.path, 'utf8');
        const loader = getLoader(args.path);
        const transpiler = getTranspiler(loader);

        const code = transpiler.transformSync(rawCode);

        const output = await session.transform(
          { code, filename: args.path },
          undefined
        );
        output.warnings.forEach(printWarning);

        // Without CSS metadata Bun loads the file itself.
        if (!output.changed) {
          return undefined;
        }

        if (output.css === null) {
          let contents = output.code;

          if (sourceMap && output.map) {
            const map = Buffer.from(JSON.stringify(output.map)).toString(
              'base64'
            );
            contents += `\n//# sourceMappingURL=data:application/json;base64,${map}`;
          }

          return {
            contents,
            loader,
          };
        }

        const cssText = output.css.text;
        const slug = slugify(cssText);
        const cssFilename = `${args.path.replace(
          /\.[cm]?[jt]sx?$/,
          ''
        )}_${slug}.wyw.css`.replace(/\\/g, path.posix.sep);

        let nextCssText = cssText;
        let contents = `${output.code}\nimport ${JSON.stringify(
          cssFilename
        )};\n`;

        if (sourceMap && output.css.map) {
          const map = Buffer.from(output.css.map).toString('base64');
          nextCssText += `/*# sourceMappingURL=data:application/json;base64,${map}*/`;
        }

        if (sourceMap && output.map) {
          const map = Buffer.from(JSON.stringify(output.map)).toString(
            'base64'
          );
          contents += `//# sourceMappingURL=data:application/json;base64,${map}\n`;
        }

        cssLookup.set(cssFilename, nextCssText);

        return {
          contents,
          loader,
        };
      });
    },
  };
}
