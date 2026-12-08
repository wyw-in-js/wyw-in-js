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

const runStatic = async (source: string) => {
  const root = mkdtempSync(join(tmpdir(), 'wyw-type-only-import-'));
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
            eval: { strategy: 'static' },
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
 * A type-only import is erased at compile time, so a local value with the
 * same name is the only runtime binding of that name, wherever the import
 * declaration stands in the module. Template references must resolve to the
 * local value, never to the imported module.
 */
describe('static eval with a type-only import merged with a local value', () => {
  it('resolves to the local value, not an `import type` default', async () => {
    const result = await runStatic(dedent`
      import { css } from 'test-css-processor';

      const Theme = { color: 'blue' };

      export const a = css\`color: \${Theme.color};\`;

      import type Theme from './theme';
    `);

    expect(result.cssText).toContain('color:blue');
  });

  it('resolves to the local value, not an `import type` namespace', async () => {
    const result = await runStatic(dedent`
      import { css } from 'test-css-processor';

      const Theme = { color: 'blue' };

      export const a = css\`color: \${Theme.color};\`;

      import type * as Theme from './theme';
    `);

    expect(result.cssText).toContain('color:blue');
  });
});
