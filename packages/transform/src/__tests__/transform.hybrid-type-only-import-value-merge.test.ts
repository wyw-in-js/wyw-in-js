import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { transform } from '../transform';
import type { PluginOptions } from '../types';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const THEME = dedent`
  export const color = 'red';
  export default { color: 'red' };
`;

const runHybrid = async (source: string) => {
  const root = mkdtempSync(join(tmpdir(), 'wyw-type-only-import-hybrid-'));
  const entryFile = join(root, 'entry.ts');
  writeFileSync(join(root, 'theme.ts'), THEME);
  writeFileSync(entryFile, source);

  try {
    return await transform(
      {
        cache: new TransformCacheCollection(),
        options: {
          filename: entryFile,
          root,
          pluginOptions: {
            configFile: false,
            eval: { strategy: 'hybrid' },
            tagResolver: (tagSource: string, tag: string) =>
              tagSource === 'test-css-processor' && tag === 'css'
                ? processorFile
                : null,
          } as Partial<PluginOptions> as PluginOptions,
        },
      },
      readFileSync(entryFile, 'utf8'),
      async (what: string, importer: string) => {
        if (what === 'test-css-processor') {
          return processorFile;
        }
        if (what.startsWith('.')) {
          return `${resolve(dirname(importer), what)}.ts`;
        }
        return null;
      }
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

/**
 * A type-only import is erased at compile time, so in the hybrid strategy a
 * template reference to a local value of the same name takes that value.
 */
describe('hybrid eval with a type-only import merged with a local value', () => {
  it('resolves to the local value, not an `import type` default', async () => {
    const result = await runHybrid(dedent`
      import { css } from 'test-css-processor';

      const Theme = { color: 'blue' };

      export const a = css\`color: \${Theme.color};\`;

      import type Theme from './theme';
    `);

    expect(result.cssText).toContain('color:blue');
  });

  it('resolves to the local value, not an `import type` namespace', async () => {
    const result = await runHybrid(dedent`
      import { css } from 'test-css-processor';

      const Theme = { color: 'blue' };

      export const a = css\`color: \${Theme.color};\`;

      import type * as Theme from './theme';
    `);

    expect(result.cssText).toContain('color:blue');
  });
});
