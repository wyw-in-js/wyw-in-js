import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import * as esbuild from 'esbuild';

import { createHostSession, type HostSession } from '@wyw-in-js/transform';

// Every build may start an eval runner, and the first one loads the pipeline.
const TIMEOUT = 60_000;

const PROCESSORS = 'wyw-test-processors';

const CSS_PROCESSOR = path.resolve(
  __dirname,
  '../../../transform/src/__tests__/__fixtures__/test-css-processor.js'
);

type SessionHolder = { session: HostSession | null };

/**
 * A plugin that keeps one host session, and with it one transform cache, for
 * the whole life of an esbuild context, as a bundler in watch mode keeps its
 * cache across rebuilds.
 */
const longLivedSession = (holder: SessionHolder): esbuild.Plugin => ({
  name: 'wyw-long-lived-session',
  setup(build) {
    const cssFiles = new Map<string, string>();

    build.onResolve({ filter: /\.wyw\.css$/ }, (args) => ({
      namespace: 'wyw-css',
      path: args.path,
    }));

    build.onLoad({ filter: /.*/, namespace: 'wyw-css' }, (args) => ({
      contents: cssFiles.get(args.path),
      loader: 'css',
    }));

    build.onLoad({ filter: /\.js$/ }, async (args) => {
      // eslint-disable-next-line no-param-reassign
      holder.session ??= createHostSession({
        bundler: {
          resolve: async ({ importer, specifier }) => {
            const resolved = await build.resolve(specifier, {
              kind: 'import-statement',
              resolveDir: path.dirname(importer),
            });
            if (resolved.errors.length > 0) {
              throw new Error(`Cannot resolve ${specifier}`);
            }

            return resolved.path;
          },
          root: process.cwd(),
        },
        options: {
          configFile: false,
          // Loading DOM emulation is most of the startup of an eval runner.
          features: { happyDOM: false },
          tagResolver: (source, tag) =>
            source === PROCESSORS && tag === 'css' ? CSS_PROCESSOR : null,
        },
      });

      const code = readFileSync(args.path, 'utf8');
      const output = await holder.session.transform(
        { code, filename: args.path },
        undefined
      );
      if (!output.changed || output.css === null) {
        return { contents: code, loader: 'js' };
      }

      const cssFile = `${path.basename(args.path)}_${cssFiles.size}.wyw.css`;
      cssFiles.set(cssFile, output.css.text);

      return {
        contents: `import ${JSON.stringify(cssFile)}; ${output.code}`,
        loader: 'js',
        resolveDir: path.dirname(args.path),
      };
    });
  },
});

const createProject = (files: Readonly<Record<string, string>>): string => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-esbuild-long-lived-cache-'))
  );
  Object.entries(files).forEach(([name, content]) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  });

  return root;
};

const outputOf = (result: esbuild.BuildResult, extension: string) =>
  (result.outputFiles ?? [])
    .filter((file) => file.path.endsWith(extension))
    .map((file) => file.text)
    .join('');

describe('esbuild with one transform cache across rebuilds', () => {
  let cwd: string;
  let root: string;
  const holder: SessionHolder = { session: null };

  beforeEach(() => {
    cwd = process.cwd();
  });

  // Not in a `finally` of the test: after a timeout bun starts the next test
  // while the test body still runs, and a late chdir would move that test.
  afterEach(async () => {
    await holder.session?.close();
    holder.session = null;
    process.chdir(cwd);
    if (root) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it(
    'keeps every edit of a transitive dependency across rebuilds with one cache',
    async () => {
      // Computed values: the runner has to evaluate both modules, static
      // resolution cannot read them.
      const palette = (tone: string) =>
        `export const tone = (() => '${tone}')();\n`;
      root = createProject({
        'src/palette.js': palette('start'),
        'src/theme.js':
          "import { tone } from './palette';\n\nexport const themeColor = (() => `c-${tone}`)();\n",
        'src/index.js': [
          `import { css } from '${PROCESSORS}';`,
          "import { themeColor } from './theme';",
          '',
          'export const style = css`color: ${themeColor};`;',
          '',
        ].join('\n'),
      });
      // The session takes the working directory as the root of the project.
      process.chdir(root);

      const context = await esbuild.context({
        bundle: true,
        entryPoints: [path.join(root, 'src', 'index.js')],
        external: [PROCESSORS],
        format: 'esm',
        outdir: path.join(root, 'dist'),
        plugins: [longLivedSession(holder)],
        write: false,
      });

      try {
        const seen = [outputOf(await context.rebuild(), '.css')];
        for (const tone of ['first', 'second', 'third']) {
          writeFileSync(path.join(root, 'src', 'palette.js'), palette(tone));
          // eslint-disable-next-line no-await-in-loop
          seen.push(outputOf(await context.rebuild(), '.css'));
        }

        expect(
          seen.map((css) => /color:\s*([\w-]+)/.exec(css)?.[1] ?? css)
        ).toEqual(['c-start', 'c-first', 'c-second', 'c-third']);
      } finally {
        await context.dispose();
      }
    },
    TIMEOUT
  );
});
