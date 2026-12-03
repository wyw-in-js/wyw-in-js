import { spawnSync } from 'child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { rollup } from 'rollup';
import type { Plugin } from 'rollup';

// The first evaluation spawns the eval runner and loads the pipeline.
const TIMEOUT = 60_000;

const PROCESSORS = 'wyw-test-processors';

const rollupOutputPath = path.resolve(
  __dirname,
  '__fixtures__',
  'rollup-output.ts'
);

const fixture = (name: string) =>
  path.resolve(
    __dirname,
    '../../../transform/src/__tests__/__fixtures__',
    name
  );

const TAGS: Readonly<Record<string, string>> = {
  // Reports a diagnostic with severity `error`.
  blocked: fixture('test-error-diagnostic-processor.js'),
  css: fixture('test-css-processor.js'),
  // Builds in preeval and skips in collect: changed code without metadata.
  late: fixture('test-skip-in-collect-processor.js'),
  // Reports a diagnostic with severity `warning`.
  warned: fixture('test-diagnostic-processor.js'),
};

// The plugin of a test file that other test files of this package do not
// share: some of them mock the transform for the whole process. The query
// is for bun, which gives the module an instance of its own.
// eslint-disable-next-line import/no-unresolved
const loadWywInJS = () => import('../index?host-session');

type Report = {
  code: string | null;
  css: string[];
  error: string | null;
  warnings: string[];
};

const createProject = (files: Readonly<Record<string, string>>): string => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-rollup-host-session-'))
  );
  const write = (name: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  };

  write(
    'wyw-in-js.config.cjs',
    [
      `const tags = ${JSON.stringify(TAGS)};`,
      '',
      'module.exports = {',
      // Loading DOM emulation is most of the startup of an eval runner.
      '  features: { happyDOM: false },',
      '  tagResolver(source, tag) {',
      `    return source === ${JSON.stringify(
        PROCESSORS
      )} ? tags[tag] ?? null : null;`,
      '  },',
      '};',
      '',
    ].join('\n')
  );
  Object.entries(files).forEach(([name, content]) => write(name, content));

  return root;
};

const runRollup = (
  root: string,
  options: Record<string, unknown> = {}
): Report => {
  const result = spawnSync(
    process.execPath,
    [rollupOutputPath, JSON.stringify(options)],
    { cwd: root, encoding: 'utf8', timeout: 50_000 }
  );

  expect(result.error).toBeUndefined();
  if (result.status !== 0) {
    throw new Error(`The build process failed:\n${result.stderr}`);
  }

  return JSON.parse(result.stdout);
};

describe('rollup host session', () => {
  let root: string | null = null;

  afterEach(() => {
    if (root) {
      rmSync(root, { force: true, recursive: true });
      root = null;
    }
  });

  it(
    'leaves a file without CSS metadata to Rollup',
    () => {
      root = createProject({
        'src/theme.js': "export const color = 'red';\n",
        'src/index.js': [
          `import { late } from '${PROCESSORS}';`,
          "import { color } from './theme';",
          '',
          'export const lateStyle = late`color: ${color};`;',
          '',
        ].join('\n'),
      });

      const report = runRollup(root);

      expect(report.error).toBeNull();
      expect(report.code).toContain('late`color: ${');
      expect(report.css).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'reports processor diagnostics of every severity to onwarn',
    () => {
      root = createProject({
        'src/index.js': [
          `import { blocked, warned } from '${PROCESSORS}';`,
          'export const warnedStyle = warned`color: red;`;',
          'export const blockedStyle = blocked`color: green;`;',
          '',
        ].join('\n'),
      });

      const report = runRollup(root);

      expect(report.error).toBeNull();
      expect(report.css.join('')).toContain('color:red;');
      expect(report.css.join('')).toContain('color:green;');
      const index = path.join(root, 'src', 'index.js');
      expect(report.warnings).toContainEqual(
        expect.stringContaining(
          '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.\n' +
            `  at ${index}:2:28 (warnedStyle)`
        )
      );
      expect(report.warnings).toContainEqual(
        expect.stringContaining(
          '[wyw-in-js] error [test/blocking-rule] This rule blocks the build.\n' +
            `  at ${index}:3:29 (blockedStyle)`
        )
      );
    },
    TIMEOUT
  );

  it(
    'reports the runner output of a failed transform to onwarn and fails the build',
    () => {
      root = createProject({
        // A computed value: the runner has to evaluate the module.
        'src/broken.js': [
          'export const color = (() => {',
          "  console.error('dependency evaluation log line');",
          "  throw new Error('dependency evaluation failure');",
          '})();',
          '',
        ].join('\n'),
        'src/index.js': [
          `import { css } from '${PROCESSORS}';`,
          "import { color } from './broken';",
          '',
          'export const brokenStyle = css`color: ${color};`;',
          '',
        ].join('\n'),
      });

      const report = runRollup(root, { evalConsole: 'warning' });

      expect(report.error).toContain('dependency evaluation failure');
      expect(report.warnings).toContainEqual(
        expect.stringMatching(
          /\[wyw-runner:[^\]]*stderr\] dependency evaluation log line/
        )
      );
    },
    TIMEOUT
  );

  it('gives two instances in one plugin list their own cache keys', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const first = wywInJS();
    const second = wywInJS();
    // A virtual entry: the plugins transform no file of this build.
    const entry: Plugin = {
      name: 'virtual-entry',
      load: (id) => (id === '\0entry' ? 'export default 1;\n' : null),
      resolveId: (id) => (id === 'entry' ? '\0entry' : null),
    };

    const bundle = await rollup({
      input: 'entry',
      plugins: [first, entry, second],
    });
    await bundle.close();

    expect([first.cacheKey, second.cacheKey]).toEqual([
      'wyw-in-js:0',
      'wyw-in-js:1',
    ]);
  });
});
