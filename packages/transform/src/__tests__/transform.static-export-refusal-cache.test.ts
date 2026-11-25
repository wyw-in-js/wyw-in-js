import { readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

import {
  withProject,
  type Project,
  type ProjectFiles,
} from './__utils__/project';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const staticFailure = 'cannot fall back to the build-time evaluator';

// More refusals than the resolver retries before it answers from its cache.
const REFUSED_RUNS = 3;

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

const runStaticTransform = (
  project: Project,
  cache: TransformCacheCollection
) => {
  const filename = project.path('entry.js');

  return transform(
    {
      cache,
      options: {
        filename,
        root: project.root,
        pluginOptions: {
          configFile: false,
          eval: { strategy: 'static' },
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
};

const entry = dedent`
  import { css } from 'test-css-processor';
  import { color } from './barrel.js';

  export const className = css\`
    color: ${'${color}'};
  \`;
`;

// Refuses `color` with one cache several times, edits `file`, and returns
// what the next transform with the same cache gives.
const transformAfterEdit = (
  files: ProjectFiles,
  file: string,
  content: string
) =>
  withProject(files, async (project) => {
    const cache = new TransformCacheCollection();
    try {
      for (let run = 0; run < REFUSED_RUNS; run += 1) {
        // eslint-disable-next-line no-await-in-loop
        await expect(runStaticTransform(project, cache)).rejects.toThrow(
          staticFailure
        );
      }

      writeFileSync(project.path(file), content);

      return await runStaticTransform(project, cache);
    } finally {
      disposeEvalBroker(cache);
    }
  });

describe('static export refusals after an edit', () => {
  it('resolves again once a file of a named re-export chain becomes static', async () => {
    const result = await transformAfterEdit(
      {
        'tokens.js': `export const color = String('red');`,
        'barrel.js': `export { color } from './tokens.js';`,
        'entry.js': entry,
      },
      'tokens.js',
      `export const color = 'red';`
    );

    expect(result.cssText).toContain('color:red');
  });

  it('resolves again once a star source stops exporting a conflicting name', async () => {
    const result = await transformAfterEdit(
      {
        'red.js': `export const color = 'red';`,
        'blue.js': `export const color = 'blue';`,
        'barrel.js': dedent`
          export * from './red.js';
          export * from './blue.js';
        `,
        'entry.js': entry,
      },
      'blue.js',
      `export const size = 4;`
    );

    expect(result.cssText).toContain('color:red');
  });
});
