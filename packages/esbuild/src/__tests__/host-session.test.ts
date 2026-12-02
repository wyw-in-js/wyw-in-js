import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import * as esbuild from 'esbuild';

import wywInJS from '../index';

// Every build may start an eval runner, and the first one loads the pipeline.
const TIMEOUT = 60_000;

const PROCESSORS = 'wyw-test-processors';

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

const styled = (tag: string, imports: string, css: string) =>
  [
    `import { ${tag} } from '${PROCESSORS}';`,
    imports,
    '',
    `export const style = ${tag}\`${css}\`;`,
    '',
  ].join('\n');

const createProject = (files: Readonly<Record<string, string>>): string => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-esbuild-host-session-'))
  );
  Object.entries(files).forEach(([name, content]) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  });

  return root;
};

const createPlugin = () =>
  wywInJS({
    configFile: false,
    // Loading DOM emulation is most of the startup of an eval runner.
    features: { happyDOM: false },
    tagResolver: (source, tag) =>
      source === PROCESSORS ? TAGS[tag] ?? null : null,
  });

const buildOptions = (root: string, entry: string) => ({
  bundle: true,
  entryPoints: [path.join(root, 'src', entry)],
  external: [PROCESSORS],
  format: 'esm' as const,
  outdir: path.join(root, 'dist'),
  write: false,
});

const outputOf = (result: esbuild.BuildResult, extension: string) =>
  (result.outputFiles ?? [])
    .filter((file) => file.path.endsWith(extension))
    .map((file) => file.text)
    .join('');

const readRunnerPid = (css: string): number => {
  const match = /--pid:\s*(\d+);/.exec(css);
  if (!match) {
    throw new Error(`No runner pid in ${JSON.stringify(css)}`);
  }

  return Number(match[1]);
};

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

/** Whether the process exits within `timeout` ms. */
const exitsWithin = async (pid: number, timeout: number): Promise<boolean> => {
  const startedAt = Date.now();
  while (isProcessAlive(pid)) {
    if (Date.now() - startedAt > timeout) {
      return false;
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }

  return true;
};

describe('esbuild host session', () => {
  let cwd: string;
  let root: string;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    cwd = process.cwd();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  // Not in a `finally` of the test: after a timeout bun starts the next test
  // while the test body still runs, and a late chdir would move that test.
  afterEach(() => {
    warnSpy.mockRestore();
    process.chdir(cwd);
    if (root) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  const enter = (files: Readonly<Record<string, string>>) => {
    root = createProject(files);
    // The plugin takes the working directory as the root of the project.
    process.chdir(root);
  };

  it(
    'keeps CSS fresh after two edits of a transitive dependency',
    async () => {
      // Computed values: the runner has to evaluate both modules, static
      // resolution cannot read them.
      const palette = (tone: string) =>
        `export const tone = (() => '${tone}')();\n`;
      enter({
        'src/palette.js': palette('start'),
        'src/theme.js':
          "import { tone } from './palette';\n\nexport const themeColor = (() => `c-${tone}`)();\n",
        'src/index.js': styled(
          'css',
          "import { themeColor } from './theme';",
          'color: ${themeColor};'
        ),
      });

      const context = await esbuild.context({
        ...buildOptions(root, 'index.js'),
        plugins: [createPlugin()],
      });

      try {
        const seen = [outputOf(await context.rebuild(), '.css')];
        for (const tone of ['first', 'second', 'third']) {
          writeFileSync(path.join(root, 'src', 'palette.js'), palette(tone));
          // eslint-disable-next-line no-await-in-loop
          seen.push(outputOf(await context.rebuild(), '.css'));
        }

        expect(
          seen.map((css) => /color:\s*([\w-]+)/.exec(css)?.[1] ?? css)
        ).toEqual(['c-start', 'c-first', 'c-second', 'c-third']);
      } finally {
        await context.dispose();
      }
    },
    TIMEOUT
  );

  it(
    'closes the eval runner of a build when it ends and evaluates again on a rebuild',
    async () => {
      enter({
        'src/pid.js': "export const pid = require('process').pid;\n",
        'src/index.js': styled(
          'css',
          "import { pid } from './pid';",
          '--pid: ${pid};'
        ),
      });

      const context = await esbuild.context({
        ...buildOptions(root, 'index.js'),
        plugins: [createPlugin()],
      });

      try {
        const runner = readRunnerPid(outputOf(await context.rebuild(), '.css'));
        expect(await exitsWithin(runner, 10_000)).toBe(true);

        const rebuilt = await context.rebuild();
        expect(outputOf(rebuilt, '.css')).toMatch(/--pid:\s*\d+;/);
      } finally {
        await context.dispose();
      }
    },
    TIMEOUT
  );

  it(
    'hands back its input without CSS for a result without CSS metadata',
    async () => {
      enter({
        'src/theme.js': "export const color = 'red';\n",
        'src/index.js': styled(
          'late',
          "import { color } from './theme';",
          'color: ${color};'
        ),
      });

      const result = await esbuild.build({
        ...buildOptions(root, 'index.js'),
        plugins: [createPlugin()],
      });

      expect(outputOf(result, '.js')).toContain('late`color: ${');
      expect(outputOf(result, '.css')).toBe('');
    },
    TIMEOUT
  );

  it(
    'reports processor diagnostics of every severity as console warnings',
    async () => {
      enter({
        'src/index.js': [
          `import { blocked, warned } from '${PROCESSORS}';`,
          'export const warnedStyle = warned`color: red;`;',
          'export const blockedStyle = blocked`color: green;`;',
          '',
        ].join('\n'),
      });

      const result = await esbuild.build({
        ...buildOptions(root, 'index.js'),
        plugins: [createPlugin()],
      });

      expect(result.errors).toEqual([]);
      const css = outputOf(result, '.css');
      expect(css).toContain('color: red;');
      expect(css).toContain('color: green;');

      const warnings = warnSpy.mock.calls.map((args) => args.join(' '));
      const index = path.join(root, 'src', 'index.js');
      expect(warnings).toContainEqual(
        '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.\n' +
          `  at ${index}:2:28 (warnedStyle)`
      );
      expect(warnings).toContainEqual(
        '[wyw-in-js] error [test/blocking-rule] This rule blocks the build.\n' +
          `  at ${index}:3:29 (blockedStyle)`
      );
    },
    TIMEOUT
  );
});
