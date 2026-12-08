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

const viteBuildOutputPath = path.resolve(
  __dirname,
  '__fixtures__',
  'vite-build-output.ts'
);
const processorPath = path.resolve(
  __dirname,
  '../../../transform/src/__tests__/__fixtures__/test-css-processor.js'
);

type BuildReport = {
  builds: {
    assets: { fileName: string; source: string }[];
    runnersAfter: number;
  }[];
  error: string | null;
  runnersAfterClose: number | null;
  runnersDuring: number;
};

const themeSource = (color: string) =>
  `export const color = (() => '${color}-' + 'light')();\n`;

/** src/index.js reads `color` from ./theme, whose value needs the eval runner. */
const createProject = (): string => {
  // `process.cwd()` is a real path after chdir (e.g. /private/var on macOS).
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-vite-build-dispose-'))
  );
  const processorDir = path.join(root, 'node_modules', 'test-css-processor');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(processorDir, { recursive: true });
  writeFileSync(
    path.join(processorDir, 'package.json'),
    JSON.stringify({ name: 'test-css-processor', main: 'index.js' })
  );
  writeFileSync(
    path.join(processorDir, 'index.js'),
    "export const css = (strings) => strings.join('');\n"
  );
  writeFileSync(
    path.join(root, 'wyw-in-js.config.cjs'),
    [
      'module.exports = {',
      '  tagResolver(source, tag) {',
      `    if (source === 'test-css-processor' && tag === 'css') return ${JSON.stringify(
        processorPath
      )};`,
      '    return null;',
      '  },',
      '};',
      '',
    ].join('\n')
  );
  writeFileSync(
    path.join(root, 'src', 'index.js'),
    [
      "import { css } from 'test-css-processor';",
      "import { color } from './theme';",
      '',
      'export const className = css`color: ${color};`;',
      '',
    ].join('\n')
  );
  writeFileSync(path.join(root, 'src', 'theme.js'), themeSource('blue'));

  return root;
};

const runBuild = (
  root: string,
  scenario: Record<string, unknown>
): BuildReport => {
  const result = spawnSync(
    process.execPath,
    [viteBuildOutputPath, JSON.stringify(scenario)],
    { cwd: root, encoding: 'utf8', timeout: 60_000 }
  );

  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  return JSON.parse(result.stdout);
};

const cssOf = (report: BuildReport) =>
  report.builds.map((item) =>
    item.assets.map((asset) => asset.source.replace(/\s/g, '')).join('')
  );

// `ps` lists the eval runners; Windows has none of it.
const describeWithPs = process.platform === 'win32' ? describe.skip : describe;

describeWithPs('vite build eval runners', () => {
  let root: string;

  beforeEach(() => {
    root = createProject();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const modes = [
    { name: 'on the main thread', options: {} },
    { name: 'in worker threads', options: { parallel: 1 } },
  ];

  it.each(modes)(
    'are gone after vite build $name',
    ({ options }) => {
      const report = runBuild(root, { input: ['src/index.js'], options });

      expect(report.error).toBeNull();
      expect(cssOf(report)).toEqual([
        expect.stringContaining('color:blue-light;'),
      ]);
      expect(report.runnersDuring).toBeGreaterThan(0);
      expect(report.builds.map((item) => item.runnersAfter)).toEqual([0]);
    },
    60_000
  );

  it.each(modes)(
    'are gone after every build of vite build --watch and after the watcher closes, $name',
    ({ options }) => {
      const report = runBuild(root, {
        input: ['src/index.js'],
        options,
        watch: {
          edits: [{ file: 'src/theme.js', content: themeSource('red') }],
        },
      });

      expect(report.error).toBeNull();
      expect(cssOf(report)).toEqual([
        expect.stringContaining('color:blue-light;'),
        expect.stringContaining('color:red-light;'),
      ]);
      expect(report.runnersDuring).toBeGreaterThan(0);
      expect(report.builds.map((item) => item.runnersAfter)).toEqual([0, 0]);
      expect(report.runnersAfterClose).toBe(0);
    },
    60_000
  );
});
