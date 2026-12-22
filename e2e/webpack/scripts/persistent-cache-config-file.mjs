import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// The loader looks for its config file from process.cwd() upwards and takes
// the first file of a fixed list. A config file that appears after a build
// with the persistent cache, ahead of the one in use, must reach the next
// build with the same cache directory, as it reaches a build without a cache.
// Every build runs in a process of its own, in the project directory, as a
// user runs it.

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const execFileAsync = promisify(execFile);
const CHILD_FLAG = '--persistent-cache-config-child';

const getArg = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`${name}=`))
    ?.slice(name.length + 1);

const runChildBuild = async () => {
  const webpack = require('webpack');
  const projectDir = process.cwd();
  const cacheDirectory = getArg('--cache-directory');

  const config = {
    mode: 'development',
    context: projectDir,
    entry: path.join(projectDir, 'index.js'),
    devtool: false,
    output: {
      path: path.join(projectDir, 'dist'),
      filename: 'bundle.js',
      clean: true,
    },
    module: {
      rules: [
        { test: /\.js$/, use: ['@wyw-in-js/webpack-loader'] },
        {
          test: /\.wyw-in-js\.css$/,
          type: 'asset/resource',
          generator: { filename: 'styles.css' },
        },
      ],
    },
    cache: cacheDirectory
      ? {
          type: 'filesystem',
          cacheDirectory,
          buildDependencies: { config: [__filename] },
        }
      : false,
    stats: 'errors-only',
  };

  await new Promise((resolve, reject) => {
    const compiler = webpack(config);
    compiler.run((err, stats) => {
      const buildError =
        err ??
        (stats?.hasErrors()
          ? new Error(stats.toString({ all: false, errors: true }))
          : undefined);
      compiler.close((closeError) => {
        const error = buildError ?? closeError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  });
};

const build = async (projectDir, cacheDirectory) => {
  await execFileAsync(
    process.execPath,
    [
      __filename,
      CHILD_FLAG,
      ...(cacheDirectory ? [`--cache-directory=${cacheDirectory}`] : []),
    ],
    { cwd: projectDir }
  );

  const css = await fs.readFile(
    path.join(projectDir, 'dist', 'styles.css'),
    'utf8'
  );
  const className = css.match(/\.([\w-]+)\s*\{/)?.[1];
  if (!className) {
    throw new Error(`No class name in the emitted CSS: ${css}`);
  }

  return className;
};

export const assertPersistentCacheConfigFile = async (pkgDir) => {
  const tempDir = await fs.mkdtemp(path.join(pkgDir, 'cache-config-'));
  const projectDir = path.join(tempDir, 'project');
  const cacheDirectory = path.join(tempDir, 'cache');

  try {
    await fs.mkdir(projectDir);
    await fs.writeFile(
      path.join(projectDir, 'index.js'),
      [
        "import { css } from '@wyw-in-js/template-tag-syntax';",
        '',
        'export const title = css`color: red;`;',
        '',
      ].join('\n')
    );
    await fs.writeFile(
      path.join(projectDir, 'wyw-in-js.config.js'),
      "module.exports = { classNameSlug: 'old_11_[hash]' };\n"
    );

    const warm = await build(projectDir, cacheDirectory);
    if (!warm.startsWith('old_11_')) {
      throw new Error(
        `The warm build did not use wyw-in-js.config.js: got "${warm}"`
      );
    }

    // `.wyw-in-jsrc.js` comes before `wyw-in-js.config.js` in the search.
    await fs.writeFile(
      path.join(projectDir, '.wyw-in-jsrc.js'),
      'module.exports = {};\n'
    );

    const cached = await build(projectDir, cacheDirectory);
    const uncached = await build(projectDir);

    if (uncached.startsWith('old_11_')) {
      throw new Error(
        `The build without a cache did not use .wyw-in-jsrc.js: got "${uncached}"`
      );
    }
    if (cached !== uncached) {
      throw new Error(
        `Webpack persistent cache kept the class name of the replaced wyw-in-js config: expected "${uncached}", got "${cached}"`
      );
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
};

if (process.argv.includes(CHILD_FLAG)) {
  runChildBuild().then(
    () => process.exit(0),
    (error) => {
      console.error(error);
      process.exit(1);
    }
  );
}
