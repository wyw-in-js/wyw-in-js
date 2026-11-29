import { readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

import { withProject } from './__utils__/project';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const resolveImport = async (
  what: string,
  importer: string
): Promise<string | null> => {
  if (what === 'test-css-processor') {
    return processorFile;
  }

  if (what.startsWith('.')) {
    return resolve(dirname(importer), what);
  }

  return null;
};

describe('barrel imports with an ignored module deeper in an export * chain', () => {
  it('evaluates the value and keeps the import on its original path', async () => {
    await withProject(
      {
        'leaf.js': `export const foo = 'red';`,
        // JSON files are ignored by the default rules.
        'data.json': `{ "size": 4 }`,
        'impure.js': dedent`
          console.log('side effect');
          export * from './leaf.js';
          export * from './data.json';
        `,
        'barrel.js': `export * from './impure.js';`,
        'entry.js': dedent`
          import { css } from 'test-css-processor';
          import { foo } from './barrel.js';

          export const className = css\`
            color: ${'${foo}'};
          \`;

          export const value = foo;
        `,
      },
      async (project) => {
        const cache = new TransformCacheCollection();
        const filename = project.path('entry.js');

        try {
          const result = await transform(
            {
              cache,
              options: {
                filename,
                root: project.root,
                pluginOptions: {
                  configFile: false,
                  eval: { strategy: 'hybrid' },
                  tagResolver: (source, tag) =>
                    source === 'test-css-processor' && tag === 'css'
                      ? processorFile
                      : null,
                },
              },
            },
            readFileSync(filename, 'utf8'),
            resolveImport
          );

          expect(result.cssText).toContain('color:red');
          expect(result.code).toContain(`from './barrel.js'`);
        } finally {
          disposeEvalBroker(cache);
        }
      }
    );
  });
});
