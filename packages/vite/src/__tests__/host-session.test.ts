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

const fixturesDir = path.resolve(__dirname, '__fixtures__');
const processorPath = path.resolve(
  __dirname,
  '../../../transform/src/__tests__/__fixtures__/test-css-processor.js'
);

type WatchReport = { builds: string[]; timedOut: boolean };

type DevReport = { error: string | null; rounds: string[][]; runners: number };

type Project = {
  configLines?: string[];
  themeSource: string;
  themeSpecifier?: string;
};

const themeSource = (color: string) =>
  [
    "import { tone } from './palette';",
    '',
    `export const color = (() => '${color}-' + tone)();`,
    '',
  ].join('\n');

const paletteSource = (tone: string) =>
  `export const tone = (() => '${tone}')();\n`;

/**
 * src/index.js reads `color` from ./theme, which reads `tone` from ./palette.
 * The values need the eval runner, and the imports are gone from the
 * transformed code.
 */
const createProject = ({
  configLines = [],
  themeSource: theme,
  themeSpecifier = './theme',
}: Project): string => {
  // `process.cwd()` is a real path after chdir (e.g. /private/var on macOS).
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-vite-host-session-'))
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
      ...configLines,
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
      `import { color } from ${JSON.stringify(themeSpecifier)};`,
      '',
      'export const className = css`color: ${color};`;',
      '',
    ].join('\n')
  );
  writeFileSync(path.join(root, 'src', 'theme.js'), theme);
  writeFileSync(path.join(root, 'src', 'palette.js'), paletteSource('light'));

  return root;
};

const runFixture = <T>(root: string, fixture: string, args: unknown[]): T => {
  const result = spawnSync(
    process.execPath,
    [
      path.join(fixturesDir, fixture),
      ...args.map((arg) => JSON.stringify(arg)),
    ],
    { cwd: root, encoding: 'utf8', timeout: 60_000 }
  );

  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  return JSON.parse(result.stdout);
};

const modes = [
  { name: 'on the main thread', options: {} },
  { name: 'in worker threads', options: { parallel: 1 } },
];

describe('vite adapter on the host session', () => {
  const roots: string[] = [];

  const project = (options: Project) => {
    const root = createProject(options);
    roots.push(root);
    return root;
  };

  afterEach(() => {
    roots.splice(0).forEach((root) => {
      rmSync(root, { recursive: true, force: true });
    });
  });

  it.each(modes)(
    'keeps CSS fresh after two edits of a transitive dependency in vite build --watch $name',
    ({ options }) => {
      const root = project({ themeSource: themeSource('blue') });
      const report = runFixture<WatchReport>(root, 'vite-build-watch.ts', [
        ['w1', 'w2', 'w3'].map((tone) => ({
          file: 'src/palette.js',
          content: paletteSource(tone),
        })),
        options,
      ]);

      expect(report.timedOut).toBe(false);
      expect(report.builds).toEqual([
        expect.stringContaining('color:blue-light;'),
        expect.stringContaining('color:blue-w1;'),
        expect.stringContaining('color:blue-w2;'),
        expect.stringContaining('color:blue-w3;'),
      ]);
    },
    60_000
  );

  it.each([
    {
      name: 'that a resolveId plugin adds',
      project: { themeSource: themeSource('blue') },
      themeIdSuffix: '?v=1',
    },
    {
      name: 'that the import specifier carries as a hash',
      project: {
        themeSource: themeSource('blue'),
        themeSpecifier: './theme.js#x',
      },
    },
  ])(
    'refreshes CSS on HMR when a dependency resolves to an id with a query or a hash $name',
    ({ project: projectOptions, themeIdSuffix }) => {
      const root = project(projectOptions);
      const report = runFixture<DevReport>(root, 'vite-dev.ts', [
        {
          edits: ['green', 'cyan'].map((color) => ({
            file: 'src/theme.js',
            content: themeSource(color),
          })),
          requests: [{ css: 'src/index.wyw-in-js.css', url: '/src/index.js' }],
          themeIdSuffix,
        },
      ]);

      expect(report.error).toBeNull();
      expect(report.rounds).toEqual([
        [expect.stringContaining('{color:blue-light;}')],
        [expect.stringContaining('{color:green-light;}')],
        [expect.stringContaining('{color:cyan-light;}')],
      ]);
    },
    60_000
  );

  it.each(modes)(
    'applies overrideContext from the wyw-in-js config file in vite build $name',
    ({ options }) => {
      const root = project({
        configLines: [
          '  overrideContext: (context) => ({',
          '    ...context,',
          "    __wywFromConfig: 'cfg',",
          '  }),',
        ],
        themeSource: [
          'export const color = (() =>',
          "  (typeof __wywFromConfig === 'undefined' ? 'missing' : __wywFromConfig) +",
          "  '-' +",
          "  (import.meta.env.SSR ? 'ssr' : 'client'))();",
          '',
        ].join('\n'),
      });
      const report = runFixture<WatchReport>(root, 'vite-build-watch.ts', [
        [],
        options,
      ]);

      expect(report.timedOut).toBe(false);
      expect(report.builds).toEqual([
        expect.stringContaining('color:cfg-client;'),
      ]);
    },
    60_000
  );
});
