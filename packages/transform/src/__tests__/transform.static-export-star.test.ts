import { existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import { EventEmitter } from '../utils/EventEmitter';

import { withProject, type Project } from './__utils__/project';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const staticFailure = 'cannot fall back to the build-time evaluator';

type Strategy = 'static' | 'hybrid';

// Resolves the processor, relative paths and packages laid out as
// `<root>/node_modules/<name>/index.js`.
const createResolver =
  (root: string) =>
  async (what: string, importer: string): Promise<string | null> => {
    if (what === 'test-css-processor') {
      return processorFile;
    }

    if (what.startsWith('.')) {
      return resolve(dirname(importer), what);
    }

    const packageMain = join(root, 'node_modules', what, 'index.js');
    return existsSync(packageMain) ? packageMain : null;
  };

const createEvalFileCounter = () => {
  let count = 0;
  const eventEmitter = new EventEmitter(
    (labels, type) => {
      if (type === 'start' && labels.method === 'transform:evalFile') {
        count += 1;
      }
    },
    () => 0,
    () => {}
  );

  return { eventEmitter, evalFiles: () => count };
};

const runTransform = (
  project: Project,
  cache: TransformCacheCollection,
  strategy: Strategy,
  eventEmitter?: EventEmitter
) => {
  const filename = project.path('entry.js');

  return transform(
    {
      cache,
      eventEmitter,
      options: {
        filename,
        root: project.root,
        pluginOptions: {
          configFile: false,
          eval: { strategy },
          tagResolver: (source, tag) =>
            source === 'test-css-processor' && tag === 'css'
              ? processorFile
              : null,
        },
      },
    },
    readFileSync(filename, 'utf8'),
    createResolver(project.root)
  );
};

const withCache = async (
  run: (cache: TransformCacheCollection) => Promise<void>
): Promise<void> => {
  const cache = new TransformCacheCollection();
  try {
    await run(cache);
  } finally {
    disposeEvalBroker(cache);
  }
};

const importColorFrom = (specifier: string) => dedent`
  import { css } from 'test-css-processor';
  import { color } from '${specifier}';

  export const className = css\`
    color: ${'${color}'};
  \`;
`;

const expectStaticFailureFor = async (
  run: Promise<unknown>,
  name: string
): Promise<void> => {
  let error: unknown = null;
  try {
    await run;
  } catch (thrown) {
    error = thrown;
  }

  expect(error).toBeInstanceOf(Error);
  const { message } = error as Error;
  expect(message).toContain(staticFailure);
  // The failure lists every unresolved value on a line of its own.
  expect(message.split('\n')).toContain(`  - ${name}`);
};

describe('static resolution of values re-exported through export *', () => {
  it('resolves a name that exactly one of two star sources exports', async () => {
    await withProject(
      {
        'other.js': `export const size = 4;`,
        'tokens.js': `export const color = 'red';`,
        'barrel.js': dedent`
          export * from './other.js';
          export * from './tokens.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const counter = createEvalFileCounter();
          const result = await runTransform(
            project,
            cache,
            'static',
            counter.eventEmitter
          );

          expect(result.cssText).toContain('color:red');
          expect(counter.evalFiles()).toBe(0);
        })
    );
  });

  it('does not run the evaluator for such a value under the hybrid strategy', async () => {
    await withProject(
      {
        'other.js': `export const size = 4;`,
        'tokens.js': `export const color = 'red';`,
        'barrel.js': dedent`
          export * from './other.js';
          export * from './tokens.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const counter = createEvalFileCounter();
          const result = await runTransform(
            project,
            cache,
            'hybrid',
            counter.eventEmitter
          );

          expect(result.cssText).toContain('color:red');
          expect(counter.evalFiles()).toBe(0);
        })
    );
  });

  it('lists the barrel and every checked star source as absolute dependencies', async () => {
    await withProject(
      {
        'other.js': `export const size = 4;`,
        'tokens.js': `export const color = 'red';`,
        'barrel.js': dedent`
          export * from './other.js';
          export * from './tokens.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const result = await runTransform(project, cache, 'static');

          expect(result.dependencies).toEqual(
            expect.arrayContaining([
              project.path('barrel.js'),
              project.path('other.js'),
              project.path('tokens.js'),
            ])
          );
          expect(result.dependencies).not.toContain('./barrel.js');
        })
    );
  });

  it('resolves one origin reached through two star paths', async () => {
    await withProject(
      {
        'tokens.js': `export const color = 'red';`,
        'first.js': `export * from './tokens.js';`,
        'second.js': `export * from './tokens.js';`,
        'barrel.js': dedent`
          export * from './first.js';
          export * from './second.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const result = await runTransform(project, cache, 'static');

          expect(result.cssText).toContain('color:red');
        })
    );
  });

  it('prefers an explicit export of the barrel over export *', async () => {
    await withProject(
      {
        'tokens.js': `export const color = 'red';`,
        'barrel.js': dedent`
          export const color = 'blue';
          export * from './tokens.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const result = await runTransform(project, cache, 'static');

          expect(result.cssText).toContain('color:blue');
        })
    );
  });

  it('leaves a name that two different star sources export unresolved', async () => {
    await withProject(
      {
        'red.js': `export const color = 'red';`,
        'blue.js': `export const color = 'blue';`,
        'barrel.js': dedent`
          export * from './red.js';
          export * from './blue.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          await expectStaticFailureFor(
            runTransform(project, cache, 'static'),
            'color'
          );
        })
    );
  });

  it('does not re-export default through export *', async () => {
    await withProject(
      {
        'tokens.js': dedent`
          export default 'red';
          export const size = 4;
        `,
        'barrel.js': `export * from './tokens.js';`,
        'entry.js': dedent`
          import { css } from 'test-css-processor';
          import color from './barrel.js';

          export const className = css\`
            color: ${'${color}'};
          \`;
        `,
      },
      (project) =>
        withCache(async (cache) => {
          await expectStaticFailureFor(
            runTransform(project, cache, 'static'),
            'color'
          );
        })
    );
  });

  it('does not keep a resolved value once another star source exports the same name', async () => {
    await withProject(
      {
        'other.js': `export const size = 4;`,
        'tokens.js': `export const color = 'red';`,
        'barrel.js': dedent`
          export * from './other.js';
          export * from './tokens.js';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          const first = await runTransform(project, cache, 'static');
          expect(first.cssText).toContain('color:red');

          writeFileSync(
            project.path('other.js'),
            dedent`
              export const size = 4;
              export const color = 'blue';
            `
          );

          await expectStaticFailureFor(
            runTransform(project, cache, 'static'),
            'color'
          );
        })
    );
  });

  it('leaves a name unresolved when a star source is a CommonJS module', async () => {
    await withProject(
      {
        'tokens.js': `export const color = 'red';`,
        'legacy.cjs': `exports.color = 'blue';`,
        'barrel.js': dedent`
          export * from './tokens.js';
          export * from './legacy.cjs';
        `,
        'entry.js': importColorFrom('./barrel.js'),
      },
      (project) =>
        withCache(async (cache) => {
          await expectStaticFailureFor(
            runTransform(project, cache, 'static'),
            'color'
          );
        })
    );
  });

  describe('CommonJS modules stay with the evaluator', () => {
    it('does not resolve a named import of a CommonJS project file statically', async () => {
      await withProject(
        {
          'tokens.cjs': `exports.color = 'red';`,
          'entry.js': importColorFrom('./tokens.cjs'),
        },
        (project) =>
          withCache(async (cache) => {
            await expectStaticFailureFor(
              runTransform(project, cache, 'static'),
              'color'
            );
          })
      );
    });

    const cjsPackage = {
      'node_modules/cjs-tokens/package.json': JSON.stringify({
        name: 'cjs-tokens',
        main: 'index.js',
      }),
      'node_modules/cjs-tokens/index.js': `exports.color = "red";`,
      'entry.js': importColorFrom('cjs-tokens'),
    };

    it('does not resolve a value of a CommonJS package statically', async () => {
      await withProject(cjsPackage, (project) =>
        withCache(async (cache) => {
          await expectStaticFailureFor(
            runTransform(project, cache, 'static'),
            'color'
          );
        })
      );
    });

    it('evaluates a value of a CommonJS package under the hybrid strategy', async () => {
      await withProject(cjsPackage, (project) =>
        withCache(async (cache) => {
          const counter = createEvalFileCounter();
          const result = await runTransform(
            project,
            cache,
            'hybrid',
            counter.eventEmitter
          );

          expect(result.cssText).toContain('color:red');
          expect(counter.evalFiles()).toBeGreaterThan(0);
        })
      );
    });
  });
});
