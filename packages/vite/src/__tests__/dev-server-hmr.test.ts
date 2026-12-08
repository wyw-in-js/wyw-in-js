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

const viteDevPath = path.resolve(__dirname, '__fixtures__', 'vite-dev.ts');
const processorPath = path.resolve(
  __dirname,
  '../../../transform/src/__tests__/__fixtures__/test-css-processor.js'
);

type DevReport = { error: string | null; rounds: string[][]; runners: number };

const paletteSource = (tone: string) =>
  `export const tone = (() => '${tone}')();\n`;

/**
 * src/index.js reads `color` from ./theme, which reads `tone` from ./palette.
 * Both values need the eval runner, and the imports are gone from the
 * transformed code, so Vite's module graph does not know about them.
 */
const createProject = (): string => {
  // `process.cwd()` is a real path after chdir (e.g. /private/var on macOS).
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-vite-dev-hmr-'))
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
  writeFileSync(
    path.join(root, 'src', 'theme.js'),
    [
      "import { tone } from './palette';",
      '',
      "export const color = (() => 'blue-' + tone)();",
      '',
    ].join('\n')
  );
  writeFileSync(path.join(root, 'src', 'palette.js'), paletteSource('light'));

  return root;
};

const runDevServer = (
  root: string,
  scenario: Record<string, unknown>
): DevReport => {
  const result = spawnSync(
    process.execPath,
    [viteDevPath, JSON.stringify(scenario)],
    { cwd: root, encoding: 'utf8', timeout: 60_000 }
  );

  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  return JSON.parse(result.stdout);
};

describe('vite dev server HMR', () => {
  let root: string;

  beforeEach(() => {
    root = createProject();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    { name: 'on the main thread', options: {} },
    { name: 'in worker threads', options: { parallel: 1 } },
  ])(
    'refreshes CSS after every edit of a transitive dependency $name',
    ({ options }) => {
      const report = runDevServer(root, {
        edits: ['w1', 'w2', 'w3'].map((tone) => ({
          file: 'src/palette.js',
          content: paletteSource(tone),
        })),
        options,
        requests: [{ css: 'src/index.wyw-in-js.css', url: '/src/index.js' }],
      });

      expect(report.error).toBeNull();
      expect(report.rounds).toEqual([
        [expect.stringContaining('{color:blue-light;}')],
        [expect.stringContaining('{color:blue-w1;}')],
        [expect.stringContaining('{color:blue-w2;}')],
        [expect.stringContaining('{color:blue-w3;}')],
      ]);
    },
    60_000
  );
});
