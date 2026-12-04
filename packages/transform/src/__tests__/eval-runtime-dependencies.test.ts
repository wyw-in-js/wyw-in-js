import * as babel from '@babel/core';
import {
  existsSync,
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

import type { ImportOverrides } from '@wyw-in-js/shared';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker, EvalBroker } from '../eval/broker';
import { shaker } from '../shaker';
import { transform } from '../transform';
import { Entrypoint } from '../transform/Entrypoint';
import {
  loadWywOptions,
  type PartialOptions,
} from '../transform/helpers/loadWywOptions';
import { withDefaultServices } from '../transform/helpers/withDefaultServices';

// The first evaluation spawns the eval runner.
const EVAL_TEST_TIMEOUT = 30_000;

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

type Files = Record<string, string>;

const writeFiles = (root: string, files: Files) => {
  Object.entries(files).forEach(([file, content]) => {
    const filename = join(root, file);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, content);
  });
};

const resolveRelative = async (what: string, importer: string) =>
  what.startsWith('.') ? resolve(dirname(importer), what) : null;

const rootReading = (module: string) =>
  [
    `import { value } from '${module}';`,
    'export const __wywPreval = { value: () => value };',
  ].join('\n');

const createServices = (
  root: string,
  filename: string,
  overrides: PartialOptions = {}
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

type Warning = { code: string; specifier?: string };

// One eval broker, and so one runner, for every root a test evaluates.
const createBroker = (root: string, overrides: PartialOptions = {}) => {
  const warnings: Warning[] = [];
  const services = createServices(root, join(root, 'entry.js'), {
    ...overrides,
    eval: {
      require: 'warn-and-run',
      onWarn: (warning) => warnings.push(warning),
      ...overrides.eval,
    },
  });
  const broker = new EvalBroker(services, resolveRelative);
  const evaluate = async (entry: string) => {
    const result = await broker.evaluate(
      Entrypoint.createRoot(
        services,
        entry,
        ['__wywPreval'],
        readFileSync(entry, 'utf8')
      ),
      services
    );
    return {
      dependencies: result.dependencies ?? [],
      value: result.values?.get('value'),
    };
  };

  return { broker, evaluate, warnings };
};

type TransformResult = Awaited<ReturnType<typeof transform>>;

type BareResolver = (what: string, importer: string) => string | null;

// Runs transform() for several roots on one cache. The resolver and the
// plugin options are shared by every call, as a bundler plugin shares them:
// new ones would change the cache key salt and empty the cache.
const createTransformSession = (
  root: string,
  pluginOverrides: PartialOptions = {},
  resolveBare: BareResolver = () => null
) => {
  const cache = new TransformCacheCollection();
  const asyncResolve = async (what: string, importer: string) => {
    if (what === 'test-css-processor') return processorFile;
    if (what.startsWith('.')) {
      // A relative import of a missing file stays unresolved, as in a bundler.
      const file = resolve(dirname(importer), what);
      return existsSync(file.replace(/\?.*$/, '')) ? file : null;
    }
    return resolveBare(what, importer);
  };
  const pluginOptions: PartialOptions = {
    configFile: false,
    eval: { strategy: 'execute' },
    tagResolver: (source, tag) =>
      source === 'test-css-processor' && tag === 'css' ? processorFile : null,
    ...pluginOverrides,
  };
  const run = (entry: string): Promise<TransformResult> =>
    transform(
      { cache, options: { filename: entry, root, pluginOptions } },
      readFileSync(entry, 'utf8'),
      asyncResolve
    );

  return { cache, run };
};

const cssRoot = (imports: string[], expression: string) =>
  [
    "import { css } from 'test-css-processor';",
    ...imports,
    `export const className = css\`color: \${${expression}};\`;`,
  ].join('\n');

// A module that appends a random token to its value gives a new token each
// time it is evaluated, and the same one when a root gets the exports of an
// earlier evaluation.
const withToken = (expression: string) =>
  `${expression} + '-' + Math.random().toString(36).slice(2)`;

const colorOf = (result: TransformResult) =>
  /color:([^;}]+)/.exec(result.cssText ?? '')?.[1];

// The tokens of a color that an imported module and then the root appended.
const tokensOf = (result: TransformResult) => {
  const [, imported, own] =
    /^red-(\w+)-(\w+)$/.exec(colorOf(result) ?? '') ?? [];
  return { imported, own };
};

describe('runtime require() fallbacks in dependencies', () => {
  let root: string;
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'wyw-runtime-deps-')));
  });

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    rmSync(root, { recursive: true, force: true });
  });

  const brokerFor = (overrides: PartialOptions = {}) => {
    const created = createBroker(root, overrides);
    cleanups.push(() => created.broker.dispose());
    return created;
  };

  const transformSession = (
    pluginOverrides?: PartialOptions,
    resolveBare?: BareResolver
  ) => {
    const session = createTransformSession(root, pluginOverrides, resolveBare);
    cleanups.push(() => disposeEvalBroker(session.cache));
    return session;
  };

  describe('through the eval broker', () => {
    const rootRequiringData = [
      'export const __wywPreval = {',
      "  value: () => String(require('./data.cjs').v),",
      '};',
    ].join('\n');

    it(
      'reports the specifier of a root fallback after the first evaluation',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'entry.js': rootRequiringData,
        });
        const { evaluate, warnings } = brokerFor();

        const first = await evaluate(join(root, 'entry.js'));

        expect(first.value).toBe('red');
        expect(warnings.map(({ code }) => code)).toContain('require-fallback');
        expect(first.dependencies).toContain('./data.cjs');
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'keeps the specifier of a root fallback after the root is evaluated again',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'entry.js': rootRequiringData,
        });
        const { evaluate } = brokerFor();

        await evaluate(join(root, 'entry.js'));
        const second = await evaluate(join(root, 'entry.js'));

        expect(second.value).toBe('red');
        expect(second.dependencies).toContain('./data.cjs');
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'reports the file of a fallback in a module that another root evaluated first',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'lib.js': "export const value = String(require('./data.cjs').v);",
          'entry.js': rootReading('./lib.js'),
          'second.js': rootReading('./lib.js'),
        });
        const { evaluate } = brokerFor();

        await evaluate(join(root, 'entry.js'));
        const second = await evaluate(join(root, 'second.js'));

        expect(second.value).toBe('red');
        expect(second.dependencies).toContain(join(root, 'data.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'reports a root fallback that an override allows without a warning',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'entry.js': rootRequiringData,
        });
        const { evaluate, warnings } = brokerFor({
          importOverrides: { './data.cjs': { unknown: 'allow' } },
        });

        const result = await evaluate(join(root, 'entry.js'));

        expect(result.value).toBe('red');
        expect(warnings.map(({ code }) => code)).not.toContain(
          'require-fallback'
        );
        expect(result.dependencies).toContain('./data.cjs');
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'does not report a fallback of an imported module into node_modules',
      async () => {
        writeFiles(root, {
          'node_modules/tokens-pkg/index.js': "exports.v = 'red';",
          'lib.js': "export const value = String(require('tokens-pkg').v);",
          'entry.js': rootReading('./lib.js'),
        });
        const { evaluate, warnings } = brokerFor();

        const result = await evaluate(join(root, 'entry.js'));

        expect(result.value).toBe('red');
        expect(warnings.map(({ code }) => code)).toContain('require-fallback');
        expect(
          result.dependencies.filter((dependency) =>
            dependency.includes('node_modules')
          )
        ).toEqual([]);
      },
      EVAL_TEST_TIMEOUT
    );
  });

  describe('through transform() with one cache', () => {
    const allowData: ImportOverrides = { './data.cjs': { unknown: 'allow' } };

    const twoRoots = {
      'first.js': cssRoot(["import { color } from './lib.js';"], 'color'),
      'second.js': cssRoot(["import { color } from './lib.js';"], 'color'),
    };

    // Each run below the first is a rebuild in watch mode: the same broker
    // and the same live runner evaluate the root again.
    it(
      'reports the file of a fallback in an imported module, also when the root is transformed again',
      async () => {
        const entry = join(root, 'entry.js');
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'lib.js': `export const color = ${withToken(
            "String(require('./data.cjs').v)"
          )};`,
          'entry.js': cssRoot(
            ["import { color } from './lib.js';"],
            withToken('color')
          ),
        });
        const { run } = transformSession();

        const first = await run(entry);
        const second = await run(entry);

        const firstTokens = tokensOf(first);
        const secondTokens = tokensOf(second);
        expect(firstTokens.own).toBeDefined();
        expect(secondTokens.own).toBeDefined();
        // The root is evaluated again, and lib.js is reused.
        expect(secondTokens.own).not.toBe(firstTokens.own);
        expect(secondTokens.imported).toBe(firstTokens.imported);
        expect(first.dependencies).toContain(join(root, 'data.cjs'));
        expect(second.dependencies).toContain(join(root, 'data.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'keeps the specifier of a dynamic import that the root executes when the root is transformed again',
      async () => {
        const entry = join(root, 'entry.js');
        writeFiles(root, {
          'theme.js': `export const color = ${withToken("String('red')")};`,
          'entry.js': cssRoot(
            [
              "import { color } from './theme.js';",
              "const value = (import('./missing-module.js').catch(() => null), color);",
            ],
            'value'
          ),
        });
        const { run } = transformSession();

        const first = await run(entry);
        const second = await run(entry);

        expect(colorOf(first)).toMatch(/^red-/);
        expect(first.dependencies).toContain('./missing-module.js');
        expect(second.dependencies).toContain('./missing-module.js');
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'evaluates again a module with a fallback instead of reusing its exports after the broker is disposed',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'lib.js': `export const color = ${withToken(
            "String(require('./data.cjs').v)"
          )};`,
          ...twoRoots,
        });
        const { cache, run } = transformSession({ importOverrides: allowData });

        const first = await run(join(root, 'first.js'));
        disposeEvalBroker(cache);
        const second = await run(join(root, 'second.js'));

        expect(colorOf(first)).toMatch(/^red-/);
        expect(colorOf(second)).toMatch(/^red-/);
        expect(colorOf(second)).not.toBe(colorOf(first));
        expect(second.dependencies).toContain(join(root, 'data.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'keeps the mark of a module id with a query after its file is invalidated',
      async () => {
        const lib = join(root, 'lib.js');
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'lib.js': `export const color = ${withToken(
            "String(require('./data.cjs').v)"
          )};`,
          'first.js': cssRoot(
            ["import { color } from './lib.js?v=1';"],
            'color'
          ),
          'second.js': cssRoot(
            ["import { color } from './lib.js?v=1';"],
            'color'
          ),
        });
        const { cache, run } = transformSession({ importOverrides: allowData });

        const first = await run(join(root, 'first.js'));
        cache.invalidateForFile(lib);
        // Another consumer takes the invalidation of this id before the
        // broker does, as the legacy module evaluation does.
        cache.consumeInvalidation(`${lib}?v=1`);
        disposeEvalBroker(cache);
        const second = await run(join(root, 'second.js'));

        expect(colorOf(second)).toMatch(/^red-/);
        expect(colorOf(second)).not.toBe(colorOf(first));
        expect(second.dependencies).toContain(join(root, 'data.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'evaluates again a module whose value comes from a fallback in a function it imports',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'helper.js': [
            'export function read() {',
            "  return String(require('./data.cjs').v);",
            '}',
          ].join('\n'),
          'lib.js': [
            "import { read } from './helper.js';",
            `export const color = ${withToken('read()')};`,
          ].join('\n'),
          ...twoRoots,
        });
        const { cache, run } = transformSession({ importOverrides: allowData });

        const first = await run(join(root, 'first.js'));
        disposeEvalBroker(cache);
        const second = await run(join(root, 'second.js'));

        expect(colorOf(second)).toMatch(/^red-/);
        expect(colorOf(second)).not.toBe(colorOf(first));
        expect(second.dependencies).toContain(join(root, 'data.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'reuses the exports of a module without fallbacks after the broker is disposed',
      async () => {
        writeFiles(root, {
          'lib.js': `export const color = ${withToken("String('red')")};`,
          ...twoRoots,
        });
        const { cache, run } = transformSession();

        const first = await run(join(root, 'first.js'));
        disposeEvalBroker(cache);
        const second = await run(join(root, 'second.js'));

        expect(colorOf(first)).toMatch(/^red-/);
        expect(colorOf(second)).toBe(colorOf(first));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'reports only the fallbacks of the variant of a module that a root evaluates',
      async () => {
        writeFiles(root, {
          'pa.cjs': "exports.v = 'red';",
          'pb.cjs': "exports.v = 'blue';",
          'lib.js': [
            "export const a = String(require('./pa.cjs').v);",
            "export const b = String(require('./pb.cjs').v);",
          ].join('\n'),
          'root-a.js': cssRoot(["import { a } from './lib.js';"], 'a'),
          'root-b.js': cssRoot(["import { b } from './lib.js';"], 'b'),
        });
        const { run } = transformSession({
          importOverrides: {
            './pa.cjs': { unknown: 'allow' },
            './pb.cjs': { unknown: 'allow' },
          },
        });

        await run(join(root, 'root-a.js'));
        await run(join(root, 'root-b.js'));
        const third = await run(join(root, 'root-a.js'));

        expect(third.cssText).toContain('color:red');
        expect(third.dependencies).toContain(join(root, 'pa.cjs'));
        expect(third.dependencies).not.toContain(join(root, 'pb.cjs'));
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'pairs a root fallback that prepare cannot see with the file it loaded',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'entry.js': cssRoot(
            [
              // prepare does not see a call through another name
              'const load = require;',
              "const data = load('./data.cjs');",
              'const color = String(data.v);',
            ],
            'color'
          ),
        });
        const { run } = transformSession();

        const result = await run(join(root, 'entry.js'));

        expect(result.cssText).toContain('color:red');
        expect(result.dependencies).toContain('./data.cjs');
        expect(result.dependencyResolutions ?? []).toContainEqual({
          source: './data.cjs',
          resolved: join(root, 'data.cjs'),
        });
      },
      EVAL_TEST_TIMEOUT
    );

    // A workspace package that a bundler resolves to its `module` field,
    // while require() in evaluated code loads its `main` field.
    const writeDualPackage = (linked: boolean) => {
      const packageDir = linked
        ? join(root, 'packages', 'dual')
        : join(root, 'node_modules', 'dual');
      writeFiles(packageDir, {
        'package.json': JSON.stringify({
          name: 'dual',
          main: 'cjs.js',
          module: 'esm.js',
        }),
        'cjs.js': "exports.b = 'cjs';",
        'esm.js': "export const a = String('esm');",
      });
      if (linked) {
        mkdirSync(join(root, 'node_modules'), { recursive: true });
        symlinkSync(packageDir, join(root, 'node_modules', 'dual'), 'dir');
      }

      return packageDir;
    };

    const resolveDualToModule = (packageDir: string) => (what: string) =>
      what === 'dual' ? join(packageDir, 'esm.js') : null;

    it(
      'reports the file of a root fallback that differs from the resolution of prepare',
      async () => {
        const packageDir = writeDualPackage(true);
        writeFiles(root, {
          'entry.js': cssRoot(["const { b } = require('dual');"], 'String(b)'),
        });
        const { run } = transformSession({}, resolveDualToModule(packageDir));

        const result = await run(join(root, 'entry.js'));

        expect(result.cssText).toContain('color:cjs');
        expect(result.dependencies).toContain('dual');
        expect(result.dependencies).toContain(join(packageDir, 'cjs.js'));
        expect(result.dependencyResolutions).toContainEqual({
          source: 'dual',
          resolved: join(packageDir, 'esm.js'),
        });
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'reports the file of a root fallback next to a static import of the same package',
      async () => {
        const packageDir = writeDualPackage(true);
        writeFiles(root, {
          'entry.js': cssRoot(
            ["import { a } from 'dual';", "const { b } = require('dual');"],
            "a + '-' + b"
          ),
        });
        const { run } = transformSession({}, resolveDualToModule(packageDir));

        const result = await run(join(root, 'entry.js'));

        expect(result.cssText).toContain('color:esm-cjs');
        expect(result.dependencies).toContain(join(packageDir, 'cjs.js'));
        expect(result.dependencyResolutions).toContainEqual({
          source: 'dual',
          resolved: join(packageDir, 'esm.js'),
        });
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'does not report a root fallback file under node_modules that differs from the resolution of prepare',
      async () => {
        const packageDir = writeDualPackage(false);
        writeFiles(root, {
          'entry.js': cssRoot(["const { b } = require('dual');"], 'String(b)'),
        });
        const { run } = transformSession({}, resolveDualToModule(packageDir));

        const result = await run(join(root, 'entry.js'));

        expect(result.cssText).toContain('color:cjs');
        expect(result.dependencies).toEqual(['dual']);
        expect(result.dependencyResolutions).toContainEqual({
          source: 'dual',
          resolved: join(packageDir, 'esm.js'),
        });
      },
      EVAL_TEST_TIMEOUT
    );

    it(
      'pairs a mocked root fallback with the target of the mock',
      async () => {
        writeFiles(root, {
          'data.cjs': "exports.v = 'red';",
          'mock-data.cjs': "exports.v = 'green';",
          'entry.js': cssRoot(
            ["const data = require('./data.cjs');"],
            'String(data.v)'
          ),
        });
        const { run } = transformSession({
          importOverrides: { './data.cjs': { mock: './mock-data.cjs' } },
        });

        const result = await run(join(root, 'entry.js'));

        expect(result.cssText).toContain('color:green');
        expect(result.dependencies).toEqual(['./data.cjs']);
        expect(result.dependencyResolutions).toContainEqual({
          source: './data.cjs',
          resolved: join(root, 'mock-data.cjs'),
        });
      },
      EVAL_TEST_TIMEOUT
    );
  });
});
