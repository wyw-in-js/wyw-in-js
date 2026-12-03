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

// The first evaluation spawns the eval runner and loads the pipeline.
const TIMEOUT = 60_000;

const PROCESSORS = 'wyw-test-processors';

const ONWARN_ERROR = 'onwarn rejects the warning';

const buildPath = path.resolve(
  __dirname,
  '__fixtures__',
  'rollup-throwing-onwarn.ts'
);

const fixture = (name: string) =>
  path.resolve(
    __dirname,
    '../../../transform/src/__tests__/__fixtures__',
    name
  );

const TAGS: Readonly<Record<string, string>> = {
  css: fixture('test-css-processor.js'),
  // Reports a diagnostic with severity `warning`.
  warned: fixture('test-diagnostic-processor.js'),
};

type Report = {
  error: string | null;
  warnings: string[];
};

const createProject = (files: Readonly<Record<string, string>>): string => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-rollup-throwing-onwarn-'))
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
    [buildPath, JSON.stringify(options)],
    { cwd: root, encoding: 'utf8', timeout: 50_000 }
  );

  expect(result.error).toBeUndefined();
  if (result.status !== 0) {
    throw new Error(`The build process failed:\n${result.stderr}`);
  }

  return JSON.parse(result.stdout);
};

describe('rollup with an onwarn that throws', () => {
  let root: string | null = null;

  afterEach(() => {
    if (root) {
      rmSync(root, { force: true, recursive: true });
      root = null;
    }
  });

  it(
    'fails a failed transform with its own error after reporting all its runner output',
    () => {
      root = createProject({
        // A computed value: the runner has to evaluate the module. One write
        // of two lines gives the failed call two warnings of its own.
        'src/broken.js': [
          'export const color = (() => {',
          "  console.error('first evaluation log line\\nsecond evaluation log line');",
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
      expect(report.error).not.toContain(ONWARN_ERROR);
      expect(
        report.warnings
          .map((message) => /stderr\] (.*)$/.exec(message)?.[1])
          .filter(Boolean)
      ).toEqual(['first evaluation log line', 'second evaluation log line']);
    },
    TIMEOUT
  );

  it(
    'fails a successful transform with the error of onwarn',
    () => {
      root = createProject({
        'src/index.js': [
          `import { warned } from '${PROCESSORS}';`,
          'export const warnedStyle = warned`color: red;`;',
          '',
        ].join('\n'),
      });

      const report = runRollup(root);

      expect(report.error).toContain(ONWARN_ERROR);
      expect(report.warnings).toContainEqual(
        expect.stringContaining(
          '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.'
        )
      );
    },
    TIMEOUT
  );
});
