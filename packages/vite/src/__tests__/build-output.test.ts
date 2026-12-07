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
const processorsDir = path.resolve(
  __dirname,
  '../../../transform/src/__tests__/__fixtures__'
);

type Asset = { fileName: string; source: string };

type BuildOutputReport = {
  builds: { assets: Asset[]; runnersAfter: number }[];
  error: string | null;
  warnings: {
    id?: string;
    loc?: { column: number; file?: string; line: number };
    message: string;
    pluginCode?: unknown;
  }[];
};

const writeFile = (file: string, lines: string[]) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, [...lines, ''].join('\n'));
};

const writePackage = (root: string, name: string, source: string[]) => {
  const dir = path.join(root, 'node_modules', name);
  writeFile(path.join(dir, 'package.json'), [
    JSON.stringify({ name, main: 'index.js' }),
  ]);
  writeFile(path.join(dir, 'index.js'), source);
};

const tags: Record<string, string> = {
  'test-css-processor': 'test-css-processor.js',
  'test-diagnostic-processor': 'test-diagnostic-processor.js',
  'test-error-diagnostic-processor': 'test-error-diagnostic-processor.js',
};

/**
 * Entries of src/:
 * - diagnostics.js uses a processor that reports a warning and one that
 *   reports an error;
 * - filter.js imports a skipped file, a file outside src/ and a library from
 *   node_modules, each with a rule of its own;
 * - prefixed.js declares a rule that needs vendor prefixes;
 * - broken.js reads a value from a dependency that writes to stderr and
 *   throws when it is evaluated.
 */
const createProject = (): string => {
  // `process.cwd()` is a real path after chdir (e.g. /private/var on macOS).
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'wyw-vite-build-output-'))
  );

  Object.keys(tags).forEach((name) => {
    writePackage(root, name, [
      "export const css = (strings) => strings.join('');",
    ]);
  });
  writePackage(root, 'styled-lib', [
    "import { css } from 'test-css-processor';",
    '',
    'export const libraryClass = css`color: olive;`;',
  ]);

  writeFile(path.join(root, 'wyw-in-js.config.cjs'), [
    `const tags = ${JSON.stringify(
      Object.fromEntries(
        Object.entries(tags).map(([name, file]) => [
          name,
          path.join(processorsDir, file),
        ])
      )
    )};`,
    '',
    'module.exports = {',
    '  tagResolver(source, tag) {',
    "    return tag === 'css' && tags[source] ? tags[source] : null;",
    '  },',
    '};',
  ]);

  writeFile(path.join(root, 'src', 'diagnostics.js'), [
    "import { css as warned } from 'test-diagnostic-processor';",
    "import { css as blocked } from 'test-error-diagnostic-processor';",
    '',
    'export const warnedClass = warned`color: red;`;',
    'export const blockedClass = blocked`color: blue;`;',
  ]);
  writeFile(path.join(root, 'src', 'filter.js'), [
    "import { css } from 'test-css-processor';",
    "import { libraryClass } from 'styled-lib';",
    "import { outsideClass } from '../lib/outside';",
    "import { skippedClass } from './skipped';",
    '',
    'export const keptClass = css`color: green;`;',
    'export const classes = [keptClass, libraryClass, outsideClass, skippedClass];',
  ]);
  writeFile(path.join(root, 'src', 'skipped.js'), [
    "import { css } from 'test-css-processor';",
    '',
    'export const skippedClass = css`color: gray;`;',
  ]);
  writeFile(path.join(root, 'lib', 'outside.js'), [
    "import { css } from 'test-css-processor';",
    '',
    'export const outsideClass = css`color: purple;`;',
  ]);
  writeFile(path.join(root, 'src', 'prefixed.js'), [
    "import { css } from 'test-css-processor';",
    '',
    'export const prefixedClass = css`user-select: none;`;',
  ]);
  writeFile(path.join(root, 'src', 'broken.js'), [
    "import { css } from 'test-css-processor';",
    "import { tone } from './noisy';",
    '',
    'export const brokenClass = css`color: ${tone};`;',
  ]);
  writeFile(path.join(root, 'src', 'noisy.js'), [
    'export const tone = (() => {',
    "  console.error('noisy dependency is evaluated');",
    "  throw new Error('noisy dependency failed');",
    '})();',
  ]);

  return root;
};

const runBuild = (
  root: string,
  input: string[],
  options: Record<string, unknown>
): BuildOutputReport => {
  const result = spawnSync(
    process.execPath,
    [viteBuildOutputPath, JSON.stringify({ input, options })],
    { cwd: root, encoding: 'utf8', timeout: 60_000 }
  );

  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);

  return JSON.parse(result.stdout);
};

const filterOptions = {
  exclude: ['src/skipped.js'],
  include: ['src/**', 'node_modules/**'],
};

const allCss = (report: BuildOutputReport) =>
  report.builds
    .flatMap((item) => item.assets)
    .map((asset) => asset.source)
    .join('');

describe('vite build output', () => {
  let root: string;

  beforeAll(() => {
    root = createProject();
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe('of entries with diagnostics, filtered imports and prefixed rules', () => {
    let report: BuildOutputReport;

    beforeAll(() => {
      report = runBuild(
        root,
        ['src/diagnostics.js', 'src/filter.js', 'src/prefixed.js'],
        filterOptions
      );
    }, 60_000);

    it('succeeds', () => {
      expect(report.error).toBeNull();
      expect(report.builds).toHaveLength(1);
    });

    it('emits the same CSS assets as before, by name and content', () => {
      expect(report.builds[0].assets).toEqual([
        {
          fileName: 'assets/diagnostics-BAPTtkCr.css',
          source: '.w7zfz4n{color:red;}\n.bk3uaz{color:blue;}\n',
        },
        {
          fileName: 'assets/filter-NK0hOjbS.css',
          source: '.k3k0ud2{color:green;}\n',
        },
        {
          fileName: 'assets/prefixed-BbyUhwxz.css',
          source:
            '.pp2crbi{-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;}\n',
        },
      ]);
    });

    it('hands processor diagnostics of every severity to onwarn with their location and category', () => {
      const file = path.join(root, 'src', 'diagnostics.js');

      expect(report.warnings).toEqual([
        {
          id: file,
          loc: { column: 27, file, line: 4 },
          message: expect.stringContaining(
            '[wyw-in-js] warning [dx-style/raw-color] Use a design token instead of a raw color.'
          ),
          plugin: 'wyw-in-js',
          pluginCode: 'dx-style/raw-color',
        },
        {
          id: file,
          loc: { column: 28, file, line: 5 },
          message: expect.stringContaining(
            '[wyw-in-js] error [test/blocking-rule] This rule blocks the build.'
          ),
          plugin: 'wyw-in-js',
          pluginCode: 'test/blocking-rule',
        },
      ]);
    });

    it('leaves files outside include, files in exclude and libraries untransformed', () => {
      const css = allCss(report);

      expect(css).toContain('color:green;');
      expect(css).not.toContain('color:gray;');
      expect(css).not.toContain('color:purple;');
      expect(css).not.toContain('color:olive;');
    });
  });

  it('transforms the files the filter skips once include and exclude are not set', () => {
    const report = runBuild(root, ['src/filter.js'], {});
    const css = allCss(report);

    expect(report.error).toBeNull();
    expect(css).toContain('color:green;');
    expect(css).toContain('color:gray;');
    expect(css).toContain('color:purple;');
    expect(css).not.toContain('color:olive;');
  }, 60_000);

  it('transforms a library from node_modules with transformLibraries', () => {
    const report = runBuild(root, ['src/filter.js'], {
      ...filterOptions,
      transformLibraries: true,
    });
    const css = allCss(report);

    expect(report.error).toBeNull();
    expect(css).toContain('color:green;');
    expect(css).toContain('color:olive;');
    expect(css).not.toContain('color:gray;');
    expect(css).not.toContain('color:purple;');
  }, 60_000);

  it('emits no vendor prefixes with prefixer: false', () => {
    const report = runBuild(root, ['src/prefixed.js'], { prefixer: false });

    expect(report.error).toBeNull();
    expect(report.builds[0].assets).toEqual([
      {
        fileName: expect.stringMatching(/^assets\/prefixed-[\w-]+\.css$/),
        source: '.pp2crbi{user-select:none;}\n',
      },
    ]);
  }, 60_000);

  it('fails with the evaluation error and hands what the dependency wrote to stderr to onwarn', () => {
    const report = runBuild(root, ['src/broken.js'], {
      evalConsole: 'warning',
    });

    expect(report.builds).toEqual([]);
    expect(report.error).toContain('noisy dependency failed');
    expect(report.warnings).toEqual([
      expect.objectContaining({
        id: path.join(root, 'src', 'broken.js'),
        message: expect.stringMatching(
          /\[wyw-runner:vm\([^)]*\) stderr\] noisy dependency is evaluated$/
        ),
        plugin: 'wyw-in-js',
      }),
    ]);
  }, 60_000);
});
