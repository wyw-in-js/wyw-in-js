import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import colors from 'picocolors';
import prettier from 'prettier';
import { build } from 'esbuild';

import wyw from '@wyw-in-js/esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_DIR = path.resolve(__dirname, '..');

const normalizeLineEndings = (value) =>
  value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const runBuild = async (entrypoint, strategy, pluginOptions) => {
  const outDir = path.resolve(PKG_DIR, 'dist');
  await fs.rm(outDir, { recursive: true, force: true });

  await build({
    entryPoints: [path.resolve(PKG_DIR, entrypoint)],
    bundle: true,
    format: 'esm',
    outdir: outDir,
    write: true,
    plugins: [
      wyw({
        configFile: false,
        ...(strategy ? { eval: { strategy } } : {}),
        ...pluginOptions,
      }),
    ],
  });
};

const runFixture = async (entrypoint, fixture, strategy, pluginOptions) => {
  await runBuild(entrypoint, strategy, pluginOptions);

  const outDir = path.resolve(PKG_DIR, 'dist');
  const entries = await fs.readdir(outDir);
  const cssFiles = entries.filter(
    (file) =>
      file.endsWith('.wyw.css') ||
      (file.endsWith('.css') && !file.endsWith('.css.map'))
  );

  if (cssFiles.length === 0) {
    throw new Error('No .wyw.css assets were emitted');
  }

  const cssOutputRaw = (
    await Promise.all(
      cssFiles
        .sort((a, b) => a.localeCompare(b))
        .map((file) => fs.readFile(path.resolve(outDir, file), 'utf8'))
    )
  ).join('\n');

  const cssOutput = await prettier.format(normalizeLineEndings(cssOutputRaw), {
    parser: 'css',
  });
  const cssFixture = normalizeLineEndings(
    await fs.readFile(path.resolve(PKG_DIR, fixture), 'utf8')
  );

  if (cssOutput !== cssFixture) {
    console.log(colors.red('Output CSS:'));
    console.log(cssOutput);
    console.log(colors.red('Expected CSS:'));
    console.log(cssFixture);
    throw new Error('CSS output does not match fixture');
  }
};

// Every worker loads the TypeScript config file at the same time.
const runTypeScriptConfig = async () => {
  await runBuild('src/index.js', undefined, {
    configFile: path.resolve(
      PKG_DIR,
      'fixtures/typescript-config/wyw-in-js.config.ts'
    ),
    parallel: 2,
  });

  const outDir = path.resolve(PKG_DIR, 'dist');
  const cssFiles = (await fs.readdir(outDir)).filter((file) =>
    file.endsWith('.css')
  );
  const css = (
    await Promise.all(
      cssFiles.map((file) => fs.readFile(path.resolve(outDir, file), 'utf8'))
    )
  ).join('\n');
  const classNames = css.match(/\.[\w-]+-ts-config\s*\{/g) ?? [];

  if (classNames.length !== 2) {
    throw new Error(
      `Expected two class names from the TypeScript config, got:\n${css}`
    );
  }
};

const main = async () => {
  console.log(colors.blue('Package directory:'), PKG_DIR);
  await runFixture('src/index.js', 'fixture.css');
  await runFixture('src/index.js', 'fixture.css', undefined, { parallel: 2 });
  await runTypeScriptConfig();
  await runFixture(
    'fixtures/dangerous-controls/index.js',
    'fixtures/dangerous-controls/expected.css',
    'execute'
  );
  await runFixture(
    'fixtures/global-selectors/index.js',
    'fixtures/global-selectors/expected.css'
  );
  // A mock through the `#imports` of the importer's package takes effect. File
  // keys start with `./`, which a leading `**` does not match.
  await runFixture(
    'fixtures/import-overrides/index.js',
    'fixtures/import-overrides/expected.css',
    'execute',
    {
      importOverrides: {
        './**/import-overrides/theme.js': { mock: '#theme' },
      },
    }
  );
  // The same mock is resolved with the configured export conditions.
  await runFixture(
    'fixtures/import-overrides/index.js',
    'fixtures/import-overrides/expected.css',
    'execute',
    {
      conditionNames: ['custom', '...'],
      importOverrides: {
        './**/import-overrides/theme.js': { mock: '#theme' },
      },
    }
  );
  // Circular imports between files evaluated at build time, with
  // importOverrides configured: the override matches nothing, but the
  // resolution of imports walks the importer chain that the cycle made cyclic.
  await runFixture(
    'fixtures/circular-import-overrides/index.js',
    'fixtures/circular-import-overrides/expected.css',
    undefined,
    { importOverrides: { 'unused-package': { noShake: true } } }
  );
  await runFixture(
    'fixtures/circular-import-overrides/index.js',
    'fixtures/circular-import-overrides/expected.css',
    'execute',
    { importOverrides: { 'unused-package': { noShake: true } } }
  );
};

main().then(
  () => {
    console.log(colors.green('✅ esbuild E2E test passed'));
    process.exit(0);
  },
  (error) => {
    console.error(colors.red('Error:'), error);
    process.exit(1);
  }
);
