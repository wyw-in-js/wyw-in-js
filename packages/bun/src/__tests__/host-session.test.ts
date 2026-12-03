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

// Every build may start an eval runner, and the first one loads the pipeline.
const TIMEOUT = 60_000;

const PROCESSORS = 'wyw-test-processors';

const bunBuildsPath = path.resolve(__dirname, '__fixtures__', 'bun-builds.ts');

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

// The evaluated `pid` is the process id of the eval runner of the build.
const RUNNER_SOURCES: Readonly<Record<string, string>> = {
  'src/pid.js': "export const pid = require('process').pid;\n",
  'src/index.js': [
    `import { css } from '${PROCESSORS}';`,
    "import { pid } from './pid';",
    '',
    'export const runner = css`--pid: ${pid};`;',
    '',
  ].join('\n'),
};

type BuildReport = {
  css: string;
  js: string;
  runnerExited?: boolean;
};

type BuildsOptions = {
  builds?: number;
  concurrent?: boolean;
  runnerExitTimeout?: number;
};

const createProject = (files: Readonly<Record<string, string>>): string => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-bun-host-session-'))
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

const runBuilds = (root: string, options: BuildsOptions = {}) => {
  const result = spawnSync(
    process.execPath,
    [bunBuildsPath, JSON.stringify(options)],
    { cwd: root, encoding: 'utf8', timeout: 50_000 }
  );

  expect(result.error).toBeUndefined();
  if (result.status !== 0) {
    throw new Error(`The builds failed:\n${result.stderr}`);
  }

  return {
    reports: JSON.parse(result.stdout) as BuildReport[],
    stderr: result.stderr,
  };
};

describe('bun host session', () => {
  let root: string;

  afterEach(() => {
    if (root) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it(
    'closes the eval runner when the build ends',
    () => {
      root = createProject(RUNNER_SOURCES);

      const { reports } = runBuilds(root, { runnerExitTimeout: 5_000 });

      expect(reports).toHaveLength(1);
      expect(reports[0].css).toMatch(/--pid:\s*\d+;/);
      expect(reports[0].runnerExited).toBe(true);
    },
    TIMEOUT
  );

  it(
    'runs two concurrent builds of one plugin instance',
    () => {
      root = createProject(RUNNER_SOURCES);

      const { reports, stderr } = runBuilds(root, {
        builds: 2,
        concurrent: true,
      });

      expect(reports).toHaveLength(2);
      reports.forEach(({ css }) => expect(css).toMatch(/--pid:\s*\d+;/));
      expect(stderr).not.toContain('Eval broker has been disposed');
    },
    TIMEOUT
  );

  it(
    'runs the next build of the same plugin instance',
    () => {
      root = createProject(RUNNER_SOURCES);

      const { reports } = runBuilds(root, { builds: 2 });

      expect(reports).toHaveLength(2);
      reports.forEach(({ css }) => expect(css).toMatch(/--pid:\s*\d+;/));
    },
    TIMEOUT
  );

  it(
    'leaves a file without CSS metadata to Bun',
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

      const { reports } = runBuilds(root);

      expect(reports).toHaveLength(1);
      expect(reports[0].js).toContain('late`color: ${');
      expect(reports[0].css).toBe('');
    },
    TIMEOUT
  );

  it(
    'reports processor diagnostics of every severity as console warnings',
    () => {
      root = createProject({
        'src/index.js': [
          `import { blocked, warned } from '${PROCESSORS}';`,
          'export const warnedStyle = warned`color: red;`;',
          'export const blockedStyle = blocked`color: green;`;',
          '',
        ].join('\n'),
      });

      const { reports, stderr } = runBuilds(root);

      expect(reports).toHaveLength(1);
      expect(reports[0].css).toContain('color: red;');
      expect(reports[0].css).toContain('color: green;');
      const index = path.join(root, 'src', 'index.js');
      expect(stderr).toContain(
        '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.\n' +
          `  at ${index}:2:28 (warnedStyle)`
      );
      expect(stderr).toContain(
        '[wyw-in-js] error [test/blocking-rule] This rule blocks the build.\n' +
          `  at ${index}:3:29 (blockedStyle)`
      );
    },
    TIMEOUT
  );
});
