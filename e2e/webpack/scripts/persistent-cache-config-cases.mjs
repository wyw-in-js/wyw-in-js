import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// A build restored from the webpack persistent cache gives the class names of
// a build without a cache after the wyw-in-js config files change: a config
// file that appears ahead of the one in use, in the same directory or in one
// closer to process.cwd(), and an edit of the config file in use, with and
// without parallel transforms. Without a change, the module comes from the
// cache. Every build runs in a process of its own, in the project directory,
// as a user runs it.

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const pkgDir = path.resolve(path.dirname(__filename), '..');
const execFileAsync = promisify(execFile);
const CHILD_FLAG = '--persistent-cache-config-cases-child';
const PARALLEL_FLAG = '--parallel';

const getArg = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`${name}=`))
    ?.slice(name.length + 1);

const runChildBuild = async () => {
  const webpack = require('webpack');
  const projectDir = process.cwd();
  const cacheDirectory = getArg('--cache-directory');
  const parallel = process.argv.includes(PARALLEL_FLAG);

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
        {
          test: /\.js$/,
          use: [
            {
              loader: '@wyw-in-js/webpack-loader',
              options: parallel ? { parallel: 2 } : {},
            },
          ],
        },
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

  const fallbacks = [];
  const report = await new Promise((resolve, reject) => {
    const compiler = webpack(config);
    // The loader reports through this logger when parallel transforms run on
    // the main thread instead.
    compiler.hooks.infrastructureLog.tap(
      'wyw-in-js-e2e',
      (origin, type, args) => {
        if (origin === 'wyw-in-js' && type === 'warn') {
          fallbacks.push(args.join(' '));
        }
      }
    );
    compiler.run((err, stats) => {
      const buildError =
        err ??
        (stats?.hasErrors()
          ? new Error(stats.toString({ all: false, errors: true }))
          : undefined);
      const modules = stats
        ?.toJson({ all: false, modules: true, cachedModules: true })
        .modules?.filter((module) => module.name === './index.js');
      compiler.close((closeError) => {
        const error = buildError ?? closeError;
        if (error) {
          reject(error);
        } else {
          resolve({ built: modules?.[0]?.built });
        }
      });
    });
  });

  if (parallel && fallbacks.length > 0) {
    throw new Error(
      `The loader ran the transforms on the main thread: ${fallbacks.join(
        '; '
      )}`
    );
  }

  process.stdout.write(`${JSON.stringify(report)}\n`);
};

const build = async (projectDir, { cacheDirectory, parallel = false } = {}) => {
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      __filename,
      CHILD_FLAG,
      ...(cacheDirectory ? [`--cache-directory=${cacheDirectory}`] : []),
      ...(parallel ? [PARALLEL_FLAG] : []),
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

  const { built } = JSON.parse(stdout.trim().split('\n').pop());
  return { built, className };
};

const writeFile = (file, content) =>
  fs
    .mkdir(path.dirname(file), { recursive: true })
    .then(() => fs.writeFile(file, content));

// An edit that a timestamp snapshot cannot miss, with no wait on a timer.
const editFile = async (file, content) => {
  await fs.writeFile(file, content);
  const later = new Date(Date.now() + 5000);
  await fs.utimes(file, later, later);
};

const OLD_JS = "module.exports = { classNameSlug: 'old_11_[hash]' };\n";
const NEW_JS = "module.exports = { classNameSlug: 'new_22_[hash]' };\n";
const OLD_JSON = '{ "classNameSlug": "old_11_[hash]" }\n';
const NEW_JSON = '{ "classNameSlug": "new_22_[hash]" }\n';
const OLD_MJS = "export default { classNameSlug: 'old_11_[hash]' };\n";
const NEW_MJS = "export default { classNameSlug: 'new_22_[hash]' };\n";

// Each case names the directory a build runs in, relative to the temporary
// directory, the files before the warm build, the change after it and the
// prefix that the class name of the next builds starts with (null: no
// prefix of the config files).
const cases = [
  {
    name: 'a .wyw-in-jsrc.cjs ahead of wyw-in-js.config.js',
    files: { 'project/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      writeFile(
        path.join(dir, 'project/.wyw-in-jsrc.cjs'),
        'module.exports = {};\n'
      ),
    prefix: null,
  },
  {
    name: 'a .wyw-in-jsrc.json ahead of wyw-in-js.config.js',
    files: { 'project/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      writeFile(path.join(dir, 'project/.wyw-in-jsrc.json'), '{}\n'),
    prefix: null,
  },
  {
    name: 'a config file in a directory closer to the working directory',
    cwd: 'outer/project',
    files: { 'outer/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      writeFile(path.join(dir, 'outer/project/wyw-in-js.config.js'), NEW_JS),
    prefix: 'new_22_',
  },
  {
    name: 'an edit of wyw-in-js.config.js in use',
    files: { 'project/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      editFile(path.join(dir, 'project/wyw-in-js.config.js'), NEW_JS),
    prefix: 'new_22_',
  },
  {
    name: 'an edit of .wyw-in-jsrc.json in use',
    files: { 'project/.wyw-in-jsrc.json': OLD_JSON },
    change: (dir) =>
      editFile(path.join(dir, 'project/.wyw-in-jsrc.json'), NEW_JSON),
    prefix: 'new_22_',
  },
  {
    name: 'an edit of wyw-in-js.config.mjs in use',
    files: { 'project/wyw-in-js.config.mjs': OLD_MJS },
    change: (dir) =>
      editFile(path.join(dir, 'project/wyw-in-js.config.mjs'), NEW_MJS),
    prefix: 'new_22_',
  },
  {
    name: 'a .wyw-in-jsrc.js ahead of wyw-in-js.config.js, with parallel transforms',
    parallel: true,
    files: { 'project/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      writeFile(
        path.join(dir, 'project/.wyw-in-jsrc.js'),
        'module.exports = {};\n'
      ),
    prefix: null,
  },
  {
    name: 'an edit of wyw-in-js.config.js in use, with parallel transforms',
    parallel: true,
    files: { 'project/wyw-in-js.config.js': OLD_JS },
    change: (dir) =>
      editFile(path.join(dir, 'project/wyw-in-js.config.js'), NEW_JS),
    prefix: 'new_22_',
  },
];

const withProject = async (files, cwd, run) => {
  const tempDir = await fs.mkdtemp(path.join(pkgDir, 'cache-config-cases-'));
  const projectDir = path.join(tempDir, cwd);

  try {
    await writeFile(
      path.join(projectDir, 'index.js'),
      [
        "import { css } from '@wyw-in-js/template-tag-syntax';",
        '',
        'export const title = css`color: red;`;',
        '',
      ].join('\n')
    );
    await Promise.all(
      Object.entries(files).map(([file, content]) =>
        writeFile(path.join(tempDir, file), content)
      )
    );

    await run({
      cacheDirectory: path.join(tempDir, 'cache'),
      projectDir,
      tempDir,
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
};

const assertChangeCase = ({
  change,
  cwd = 'project',
  files,
  name,
  parallel = false,
  prefix,
}) =>
  withProject(files, cwd, async ({ cacheDirectory, projectDir, tempDir }) => {
    const warm = await build(projectDir, { cacheDirectory, parallel });
    if (!warm.className.startsWith('old_11_')) {
      throw new Error(
        `${name}: the warm build did not use the old config: got "${warm.className}"`
      );
    }

    await change(tempDir);

    const cached = await build(projectDir, { cacheDirectory, parallel });
    const uncached = await build(projectDir, { parallel });

    const expectedPrefix = prefix ?? '';
    if (
      uncached.className.startsWith('old_11_') ||
      !uncached.className.startsWith(expectedPrefix)
    ) {
      throw new Error(
        `${name}: the build without a cache did not use the new config: got "${uncached.className}"`
      );
    }
    if (cached.className !== uncached.className) {
      throw new Error(
        `${name}: the build with the persistent cache kept the class name of the old config: expected "${uncached.className}", got "${cached.className}"`
      );
    }
  });

const assertUnchangedCase = () =>
  withProject(
    { 'project/wyw-in-js.config.js': OLD_JS },
    'project',
    async ({ cacheDirectory, projectDir }) => {
      const name = 'no change';
      const warm = await build(projectDir, { cacheDirectory });
      if (warm.built !== true) {
        throw new Error(
          `${name}: the warm build did not build index.js: built is ${warm.built}`
        );
      }

      const cached = await build(projectDir, { cacheDirectory });
      if (cached.className !== warm.className) {
        throw new Error(
          `${name}: the build with the persistent cache changed the class name: expected "${warm.className}", got "${cached.className}"`
        );
      }
      if (cached.built !== false) {
        throw new Error(
          `${name}: the build with the persistent cache built index.js again: built is ${cached.built}`
        );
      }
    }
  );

const main = async () => {
  for (const testCase of cases) {
    await assertChangeCase(testCase);
    console.log(`✓ ${testCase.name}`);
  }

  await assertUnchangedCase();
  console.log('✓ no change');
  console.log('✅ Webpack persistent cache config cases passed');
};

if (process.argv.includes(CHILD_FLAG)) {
  runChildBuild().then(
    () => process.exit(0),
    (error) => {
      console.error(error);
      process.exit(1);
    }
  );
} else {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
