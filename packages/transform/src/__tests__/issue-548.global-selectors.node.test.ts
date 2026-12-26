import { spawnSync } from 'child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { join, resolve } from 'path';

// Transforms the module of the issue in a Node process, on a build of the
// sources of this package.
const packageRoot = resolve(__dirname, '..', '..');
const buildScript = resolve(
  packageRoot,
  '..',
  '..',
  'scripts/build-esm-oxc.mjs'
);
const nodeBinary =
  process.env.WYW_NODE_BINARY ||
  (process.execPath.includes('bun') ? 'node' : process.execPath);

const TIMEOUT = 120_000;

const SOURCE = `import { css } from './css.js';

export const nested = css\`
  :global(.chip) {
    color: blue;
    &:hover { color: red; }
    & .icon { opacity: 0.5; }
  }
\`;

export const globals = css\`
  :global() {
    .chip {
      margin-left: 8px;
      :dir(rtl) & { margin-left: 0; margin-right: 8px; }
    }
  }
\`;
`;

const SCRIPT = `
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { transform } from './esm/index.js';

const root = import.meta.dirname;
const filename = join(root, 'source.js');
const result = await transform(
  {
    options: {
      filename,
      root,
      pluginOptions: {
        configFile: false,
        tagResolver: (source, tag) =>
          source === './css.js' && tag === 'css'
            ? join(root, 'css-processor.cjs')
            : null,
      },
    },
  },
  readFileSync(filename, 'utf8'),
  async (specifier) => join(root, specifier)
);
console.log(JSON.stringify(result.cssText));
`;

describe(':global() selectors under Node', () => {
  let scratch: string;

  beforeAll(() => {
    // Under the package, so that the build resolves its dependencies.
    const cacheDir = join(packageRoot, 'node_modules', '.cache');
    mkdirSync(cacheDir, { recursive: true });
    scratch = mkdtempSync(join(cacheDir, 'wyw-global-selectors-node-'));
    const build = spawnSync(
      nodeBinary,
      [buildScript, '--out-dir', join(scratch, 'esm')],
      { cwd: packageRoot, encoding: 'utf8' }
    );
    if (build.status !== 0) {
      throw new Error(`build failed\n${build.stdout}\n${build.stderr}`);
    }

    writeFileSync(join(scratch, 'package.json'), '{ "type": "module" }\n');
    writeFileSync(join(scratch, 'run.mjs'), SCRIPT);
    writeFileSync(join(scratch, 'source.js'), SOURCE);
    writeFileSync(join(scratch, 'css.js'), 'export const css = () => "";\n');
    copyFileSync(
      join(__dirname, '__fixtures__', 'test-css-processor.js'),
      join(scratch, 'css-processor.cjs')
    );
  });

  afterAll(() => {
    rmSync(scratch, { force: true, recursive: true });
  });

  it(
    'keeps the selectors of the issue through transform() under Node',
    () => {
      const run = spawnSync(nodeBinary, [join(scratch, 'run.mjs')], {
        encoding: 'utf8',
        timeout: TIMEOUT,
      });
      if (run.status !== 0) {
        throw new Error(`transform failed\n${run.stdout}\n${run.stderr}`);
      }

      const lines = run.stdout.trim().split('\n');
      const cssText: unknown = JSON.parse(lines[lines.length - 1]);

      expect(cssText).toContain(
        '.chip {color:blue;}.chip:hover {color:red;}.chip .icon {opacity:0.5;}'
      );
      expect(cssText).toContain(
        '.chip {margin-left:8px;}:dir(rtl) .chip {margin-left:0;margin-right:8px;}'
      );
    },
    TIMEOUT
  );
});
