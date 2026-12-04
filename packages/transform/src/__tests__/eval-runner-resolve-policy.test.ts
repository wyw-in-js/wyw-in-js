import * as babel from '@babel/core';
import { spawnSync } from 'child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { pathToFileURL } from 'url';

import { TransformCacheCollection } from '../cache';
import { EvalBroker } from '../eval/broker';
import { getNativeFallbackPolicy } from '../resolve/resolvePolicy';
import { shaker } from '../shaker';
import { Entrypoint } from '../transform/Entrypoint';
import {
  loadWywOptions,
  type PartialOptions,
} from '../transform/helpers/loadWywOptions';
import { withDefaultServices } from '../transform/helpers/withDefaultServices';

import {
  createHarness,
  loadResult,
  stopHarness,
  type RunnerMessage,
} from './__utils__/eval-runner-harness';

// The first evaluation spawns the eval runner.
const EVAL_TEST_TIMEOUT = 30_000;

type Files = Record<string, string>;

const writeFiles = (root: string, files: Files) => {
  Object.entries(files).forEach(([file, content]) => {
    const filename = join(root, file);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, content);
  });
};

const makeRoot = (prefix: string) =>
  realpathSync(mkdtempSync(join(tmpdir(), prefix)));

// Evaluated code reports a failed require() as a value, so one evaluation can
// show what several specifiers load.
const attemptHelper = [
  'const attempt = (load) => {',
  '  try {',
  '    return load();',
  '  } catch (error) {',
  '    return `error:${error.code ?? error.message}`;',
  '  }',
  '};',
];

const prevalOf = (expression: string) =>
  [
    ...attemptHelper,
    'export const __wywPreval = {',
    `  value: () => ${expression},`,
    '};',
  ].join('\n');

const resolveRelative = async (what: string, importer: string) =>
  what.startsWith('.') ? resolve(dirname(importer), what) : null;

const createServices = (
  root: string,
  filename: string,
  overrides: PartialOptions
) =>
  withDefaultServices({
    babel,
    cache: new TransformCacheCollection(),
    options: {
      root,
      filename,
      pluginOptions: loadWywOptions({
        configFile: false,
        rules: [{ test: () => true, action: shaker }],
        babelOptions: {
          babelrc: false,
          configFile: false,
          presets: [['@babel/preset-env', { loose: true }]],
        },
        ...overrides,
      }),
    },
  });

// Evaluates `entry` through the eval broker: the broker resolves import
// edges, the runner evaluates the code and resolves require() itself.
const evaluateThroughBroker = async (
  root: string,
  entry: string,
  overrides: PartialOptions,
  asyncResolve = resolveRelative
) => {
  const services = createServices(root, entry, overrides);
  const broker = new EvalBroker(services, asyncResolve);
  try {
    const entrypoint = Entrypoint.createRoot(
      services,
      entry,
      ['__wywPreval'],
      readFileSync(entry, 'utf8')
    );
    const result = await broker.evaluate(entrypoint, services);
    return result.values?.get('value');
  } finally {
    broker.dispose();
  }
};

const nodeBinary =
  process.env.WYW_NODE_BINARY ||
  (process.execPath.includes('bun') ? 'node' : process.execPath);

const transformUnderNodeScript = [
  "import { readFileSync } from 'fs';",
  "import { dirname, resolve } from 'path';",
  '',
  'const [transformUrl, root, entry, processor, overrides] =',
  '  process.argv.slice(2);',
  'const { disposeEvalBroker, transform, TransformCacheCollection } =',
  '  await import(transformUrl);',
  'const cache = new TransformCacheCollection();',
  'try {',
  '  const result = await transform(',
  '    {',
  '      cache,',
  '      options: {',
  '        filename: entry,',
  '        root,',
  '        pluginOptions: {',
  '          configFile: false,',
  "          eval: { strategy: 'execute' },",
  '          importOverrides: JSON.parse(overrides),',
  '          tagResolver: (source, tag) =>',
  "            source === 'test-css-processor' && tag === 'css' ? processor : null,",
  '        },',
  '      },',
  '    },',
  "    readFileSync(entry, 'utf8'),",
  '    async (what, importer) => {',
  "      if (what === 'test-css-processor') return processor;",
  "      return what.startsWith('.') ? resolve(dirname(importer), what) : null;",
  '    }',
  '  );',
  '  process.stdout.write(JSON.stringify({ cssText: result.cssText }));',
  '} catch (error) {',
  '  process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }));',
  '} finally {',
  '  disposeEvalBroker(cache);',
  '}',
].join('\n');

// Runs `transform()` of the built package in a Node process, so the broker
// and the prepare stage resolve with Node rather than with Bun.
const transformUnderNode = (
  root: string,
  entry: string,
  importOverrides: Record<string, { mock: string }>
): { cssText?: string; error?: string } => {
  const processor = join(root, 'test-css-processor.cjs');
  writeFileSync(
    processor,
    readFileSync(
      join(__dirname, '__fixtures__', 'test-css-processor.js'),
      'utf8'
    ).replace(
      "require('@wyw-in-js/processor-utils')",
      `require(${JSON.stringify(
        require.resolve('@wyw-in-js/processor-utils')
      )})`
    )
  );
  const script = join(root, 'transform-under-node.mjs');
  writeFileSync(script, transformUnderNodeScript);
  const transformUrl = pathToFileURL(
    join(__dirname, '..', '..', 'esm', 'index.js')
  ).href;

  const run = spawnSync(
    nodeBinary,
    [
      script,
      transformUrl,
      root,
      entry,
      processor,
      JSON.stringify(importOverrides),
    ],
    { cwd: root, encoding: 'utf8', timeout: EVAL_TEST_TIMEOUT }
  );
  if (!run.stdout) {
    return { error: `node exited with ${run.status}: ${run.stderr}` };
  }

  return JSON.parse(run.stdout);
};

type RunnerConditions = { import: string[]; require: string[] };

const CUSTOM: RunnerConditions = {
  import: ['custom', 'node', 'import', 'default'],
  require: ['custom', 'require', 'node', 'default'],
};

// Drives one runner process directly over its protocol, as the broker does.
const startRunner = async (
  root: string,
  entry: string,
  evalOptions: Record<string, unknown>,
  nodeArgs: string[] = []
) => {
  const harness = createHarness(root, { nodeArgs });
  await harness.send({
    type: 'INIT',
    id: 'init',
    payload: {
      debugEvalFiles: false,
      entrypoint: entry,
      evalOptions: {
        errors: 'strict',
        extensions: ['.js'],
        globals: {},
        require: 'warn-and-run',
        root,
        ...evalOptions,
      },
      features: { happyDOM: false },
      reuseModules: false,
      sessionId: 1,
    },
  });
  const init = await harness.take(
    (message) => message.type === 'INIT_ACK' && message.id === 'init'
  );
  expect(init.error).toBeUndefined();
  return harness;
};

type Harness = Awaited<ReturnType<typeof startRunner>>;

// Answers every RESOLVE and LOAD of one EVAL from `modules` (resolved id ->
// code) and `resolveIds` (specifier -> RESOLVE_RESULT payload), and returns
// the EVAL_RESULT.
const evaluateWithHarness = async (
  harness: Harness,
  entry: string,
  modules: Record<string, string>,
  resolveIds: Record<string, Record<string, unknown>> = {}
): Promise<RunnerMessage> => {
  await harness.send({ type: 'EVAL', id: 'eval', payload: { id: entry } });
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const message = await harness.take(
      (next) =>
        next.type === 'LOAD' ||
        next.type === 'RESOLVE' ||
        (next.type === 'EVAL_RESULT' && next.id === 'eval'),
      5_000
    );
    if (message.type === 'EVAL_RESULT') {
      return message;
    }

    if (message.type === 'RESOLVE') {
      const specifier = String(message.payload?.specifier);
      // eslint-disable-next-line no-await-in-loop
      await harness.send({
        type: 'RESOLVE_RESULT',
        id: message.id,
        payload: resolveIds[specifier] ?? { resolvedId: null },
      });
    } else {
      const id = String(message.payload?.id);
      // eslint-disable-next-line no-await-in-loop
      await harness.send(loadResult(message, id, modules[id] ?? '', id, ['*']));
    }
  }
};

const valueOf = (result: RunnerMessage) => {
  expect(result.error).toBeUndefined();
  return (result.payload?.values as Record<string, { value: unknown }>).value
    .value;
};

describe('eval runner resolves like the broker', () => {
  const roots: string[] = [];
  const harnesses: Harness[] = [];

  const newRoot = (prefix: string) => {
    const root = makeRoot(prefix);
    roots.push(root);
    return root;
  };

  const newRunner = async (...args: Parameters<typeof startRunner>) => {
    const harness = await startRunner(...args);
    harnesses.push(harness);
    return harness;
  };

  afterEach(async () => {
    await Promise.all(
      harnesses.splice(0).map((harness) => stopHarness(harness.child))
    );
    roots
      .splice(0)
      .forEach((root) => rmSync(root, { recursive: true, force: true }));
  });

  it(
    'loads the same file for an import edge and a require() with conditionNames and resolver aliases',
    async () => {
      const root = newRoot('wyw-runner-policy-same-file-');
      writeFiles(root, {
        'node_modules/cond-pkg/package.json': JSON.stringify({
          name: 'cond-pkg',
          exports: { custom: './custom.js', default: './default.js' },
        }),
        'node_modules/cond-pkg/custom.js': "module.exports = 'custom';",
        'node_modules/cond-pkg/default.js': "module.exports = 'default';",
        'node_modules/aliased-theme/index.js': "module.exports = 'aliased';",
        'entry.js': [
          "import fromImport from 'cond-pkg';",
          "import aliasFromImport from 'theme-alias';",
          prevalOf(
            "[fromImport, attempt(() => require('cond-pkg')), aliasFromImport, attempt(() => require('theme-alias'))].join(',')"
          ),
        ].join('\n'),
      });

      const value = await evaluateThroughBroker(root, join(root, 'entry.js'), {
        conditionNames: ['custom', '...'],
        oxcOptions: {
          resolver: {
            alias: {
              'theme-alias': [
                join(root, 'node_modules', 'aliased-theme', 'index.js'),
              ],
            },
          },
        },
      });

      expect(value).toBe('custom,custom,aliased,aliased');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'applies the configured conditions without relying on Module._resolveFilename',
    async () => {
      const root = newRoot('wyw-runner-policy-conditions-');
      writeFiles(root, {
        'node_modules/cond-pkg/package.json': JSON.stringify({
          name: 'cond-pkg',
          exports: {
            custom: './custom.js',
            require: './require.js',
            default: './default.js',
          },
        }),
        'node_modules/cond-pkg/custom.js': "module.exports = 'custom';",
        'node_modules/cond-pkg/require.js': "module.exports = 'require';",
        'node_modules/cond-pkg/default.js': "module.exports = 'default';",
        // Models a Node release whose resolver ignores `options.conditions`.
        'drop-conditions.cjs': [
          "const Module = require('module');",
          'const resolveFilename = Module._resolveFilename;',
          'Module._resolveFilename = function (request, parent, isMain, options) {',
          '  const rest = options ? { ...options } : options;',
          '  if (rest) delete rest.conditions;',
          '  return resolveFilename.call(this, request, parent, isMain, rest);',
          '};',
        ].join('\n'),
      });
      const entry = join(root, 'entry.js');
      writeFileSync(entry, '');
      const harness = await newRunner(root, entry, { conditions: CUSTOM }, [
        '--require',
        join(root, 'drop-conditions.cjs'),
      ]);

      const result = await evaluateWithHarness(harness, entry, {
        [entry]: prevalOf("attempt(() => require('cond-pkg'))"),
      });

      expect(valueOf(result)).toBe('custom');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'loads the import condition for an extensionless id that the bundler returns',
    async () => {
      const root = newRoot('wyw-runner-policy-extensionless-');
      writeFiles(root, {
        'node_modules/dual-pkg/package.json': JSON.stringify({
          name: 'dual-pkg',
          exports: { import: './esm.js', require: './cjs.js' },
        }),
        'node_modules/dual-pkg/esm.js': "module.exports = 'esm';",
        'node_modules/dual-pkg/cjs.js': "module.exports = 'cjs';",
        'entry.js': [
          "import value from 'dual-pkg';",
          'export const __wywPreval = { value: () => value };',
        ].join('\n'),
      });
      // A bundler that answers with an id which is not on the disk.
      const missing = join(root, 'node_modules', 'dual-pkg', 'main');

      const value = await evaluateThroughBroker(
        root,
        join(root, 'entry.js'),
        {},
        async (what, importer) =>
          what === 'dual-pkg' ? missing : resolveRelative(what, importer)
      );

      expect(value).toBe('esm');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'picks the most specific import override for a require() in evaluated code',
    async () => {
      const root = newRoot('wyw-runner-policy-specificity-');
      writeFiles(root, {
        'node_modules/@acme/ui/package.json': JSON.stringify({
          name: '@acme/ui',
        }),
        'node_modules/@acme/ui/theme.js': "module.exports = 'real';",
        'mock-long.cjs': "module.exports = 'longest pattern';",
        'mock-specific.cjs': "module.exports = 'most specific pattern';",
        'entry.js': prevalOf("attempt(() => require('@acme/ui/theme'))"),
      });

      const value = await evaluateThroughBroker(root, join(root, 'entry.js'), {
        importOverrides: {
          '@acme/**/*/theme*': { mock: './mock-long.cjs' },
          '@acme/ui/*': { mock: './mock-specific.cjs' },
        },
      });

      expect(value).toBe('most specific pattern');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    "resolves a mock through the importer's #imports and package self-reference",
    async () => {
      const root = newRoot('wyw-runner-policy-imports-');
      writeFiles(root, {
        'package.json': JSON.stringify({
          name: 'app-pkg',
          imports: { '#theme-mock': './mocks/imports-theme.js' },
          exports: {
            '.': './entry.js',
            './theme-mock': './mocks/self-theme.js',
          },
        }),
        'theme-a.js': "export const color = String('red');",
        'theme-b.js': "export const color = String('red');",
        'mocks/imports-theme.js': "export const color = String('green');",
        'mocks/self-theme.js': "export const color = String('blue');",
        'entry.js': [
          "import { css } from 'test-css-processor';",
          "import { color as a } from './theme-a.js';",
          "import { color as b } from './theme-b.js';",
          'export const className = css`color: ${a}; background: ${b};`;',
        ].join('\n'),
      });

      // Bun resolves `#imports` and a self-reference from any `paths`, Node
      // only from a file of the package, so the broker has to run under Node.
      const result = transformUnderNode(root, join(root, 'entry.js'), {
        './theme-a.js': { mock: '#theme-mock' },
        './theme-b.js': { mock: 'app-pkg/theme-mock' },
      });

      expect(result.error).toBeUndefined();
      expect(result.cssText).toContain('color:green');
      expect(result.cssText).toContain('background:blue');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'finds an extensionless mock through the importer stack and suffixes',
    async () => {
      const base = newRoot('wyw-runner-policy-stack-');
      const root = join(base, 'app');
      const entry = join(root, 'entry.js');
      const helper = join(base, 'lib', 'helper.js');
      // The mock is a workspace package linked into the root's node_modules
      // only, and its file needs a suffix that Node does not try.
      writeFiles(base, {
        'packages/mock-pkg/package.json': JSON.stringify({ name: 'mock-pkg' }),
        'packages/mock-pkg/theme.ts': "module.exports = 'mocked';",
        'lib/node_modules/real-dep/index.js': "module.exports = 'real';",
        'app/entry.js': '',
      });
      mkdirSync(join(root, 'node_modules'));
      symlinkSync(
        join(base, 'packages', 'mock-pkg'),
        join(root, 'node_modules', 'mock-pkg'),
        'dir'
      );
      const harness = await newRunner(root, entry, {
        importOverrides: { 'real-dep': { mock: 'mock-pkg/theme' } },
      });

      const result = await evaluateWithHarness(
        harness,
        entry,
        {
          [entry]: [
            "import { value } from '../lib/helper.js';",
            'export const __wywPreval = { value: () => value };',
          ].join('\n'),
          [helper]: [
            ...attemptHelper,
            "export const value = attempt(() => require('real-dep'));",
          ].join('\n'),
        },
        { '../lib/helper.js': { resolvedId: helper } }
      );

      expect(valueOf(result)).toBe('mocked');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'applies conditionNames to a user mock on an import edge and in require()',
    async () => {
      const root = newRoot('wyw-runner-policy-mock-conditions-');
      writeFiles(root, {
        'node_modules/real-dep/index.js': "module.exports = 'real';",
        'node_modules/mock-pkg/package.json': JSON.stringify({
          name: 'mock-pkg',
          exports: { custom: './custom.js', default: './default.js' },
        }),
        'node_modules/mock-pkg/custom.js': "module.exports = 'custom';",
        'node_modules/mock-pkg/default.js': "module.exports = 'default';",
        'entry.js': [
          "import fromImport from 'real-dep';",
          prevalOf(
            "[fromImport, attempt(() => require('real-dep'))].join(',')"
          ),
        ].join('\n'),
      });

      const value = await evaluateThroughBroker(root, join(root, 'entry.js'), {
        conditionNames: ['custom', '...'],
        importOverrides: { 'real-dep': { mock: 'mock-pkg' } },
      });

      expect(value).toBe('custom,custom');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'keeps Node conditions for a mock that names the import itself',
    async () => {
      const root = newRoot('wyw-runner-policy-self-mock-');
      writeFiles(root, {
        'node_modules/react/package.json': JSON.stringify({
          name: 'react',
          exports: {
            'react-server': './server.js',
            default: './index.js',
          },
        }),
        'node_modules/react/server.js': "module.exports = 'server';",
        'node_modules/react/index.js': "module.exports = 'index';",
        'entry.js': [
          "import fromImport from 'react';",
          prevalOf("[fromImport, attempt(() => require('react'))].join(',')"),
        ].join('\n'),
      });

      const value = await evaluateThroughBroker(root, join(root, 'entry.js'), {
        conditionNames: ['react-server', '...'],
        importOverrides: { react: { mock: 'react' } },
      });

      expect(value).toBe('index,index');
    },
    EVAL_TEST_TIMEOUT
  );

  it("treats eval.require 'off' as an error even for a matching override", () => {
    expect(getNativeFallbackPolicy('off', { noShake: true })).toBe('error');
    expect(getNativeFallbackPolicy('off', { mock: './m' })).toBe('error');
  });

  it(
    "fails an external import with a noShake override under eval.require 'off'",
    async () => {
      const root = newRoot('wyw-runner-policy-off-');
      const pkgMain = join(root, 'node_modules', 'ext-pkg', 'index.js');
      writeFiles(root, {
        'node_modules/ext-pkg/package.json': JSON.stringify({
          name: 'ext-pkg',
        }),
        'node_modules/ext-pkg/index.js': "module.exports = 'external';",
      });
      const entry = join(root, 'entry.js');
      writeFileSync(entry, '');
      const harness = await newRunner(root, entry, {
        importOverrides: { 'ext-pkg': { noShake: true } },
        require: 'off',
      });

      const result = await evaluateWithHarness(
        harness,
        entry,
        {
          [entry]: [
            "import value from 'ext-pkg';",
            'export const __wywPreval = { value: () => value };',
          ].join('\n'),
        },
        { 'ext-pkg': { external: true, resolvedId: pkgMain } }
      );

      expect(result.error?.message).toContain('eval.require');
    },
    EVAL_TEST_TIMEOUT
  );
});
