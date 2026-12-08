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

/**
 * src/client.js and src/server.js read `color` from ./env, which the eval
 * runner computes from `import.meta.env`; .env sets VITE_COLOR.
 */
const createProject = (): string => {
  // `process.cwd()` is a real path after chdir (e.g. /private/var on macOS).
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-vite-import-meta-env-'))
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
  writeFileSync(path.join(root, '.env'), 'VITE_COLOR=red\n');
  writeFileSync(
    path.join(root, 'src', 'env.js'),
    [
      'export const color = (() =>',
      '  [',
      "    import.meta.env.SSR ? 'ssr' : 'client',",
      '    import.meta.env.VITE_COLOR,',
      '    import.meta.env.MODE,',
      "    import.meta.env.DEV ? 'dev' : 'prod',",
      "  ].join('-'))();",
      '',
    ].join('\n')
  );
  ['client', 'server'].forEach((name) => {
    writeFileSync(
      path.join(root, 'src', `${name}.js`),
      [
        "import { css } from 'test-css-processor';",
        "import { color } from './env';",
        '',
        `export const ${name}Class = css\`color: \${color};\`;`,
        '',
      ].join('\n')
    );
  });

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

// `ps` lists the eval runners; Windows has none of it.
const describeWithPs = process.platform === 'win32' ? describe.skip : describe;

describeWithPs('vite import.meta.env in evaluated code', () => {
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
    'is the one of the environment of the request on one dev server, $name',
    ({ options }) => {
      const report = runDevServer(root, {
        options,
        requests: [
          { css: 'src/client.wyw-in-js.css', url: '/src/client.js' },
          { css: 'src/server.wyw-in-js.css', ssr: true, url: '/src/server.js' },
        ],
      });

      expect(report.error).toBeNull();
      expect(report.rounds).toEqual([
        [
          expect.stringContaining('{color:client-red-development-dev;}'),
          expect.stringContaining('{color:ssr-red-development-dev;}'),
        ],
      ]);
      expect(report.runners).toBeGreaterThan(0);
      expect(report.runners).toBeLessThanOrEqual(2);
    },
    60_000
  );
});
