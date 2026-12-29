import { existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { EvalStrategy, PluginOptions } from '../types';

import { withProject } from './__utils__/project';
import type { Project, ProjectFiles } from './__utils__/project';

const processors: Record<string, string> = {
  'test-css-processor': join(
    __dirname,
    '__fixtures__',
    'test-css-processor.js'
  ),
  'test-styled-processor': join(
    __dirname,
    '__fixtures__',
    'test-styled-processor.js'
  ),
};

const resolveImport = async (what: string, importer: string) => {
  if (processors[what]) {
    return processors[what];
  }

  const file = `${resolve(dirname(importer), what)}.ts`;
  return existsSync(file) ? file : null;
};

const build = async (
  project: Project,
  strategy: EvalStrategy,
  cache: TransformCacheCollection,
  name = 'entry.ts'
) => {
  const filename = project.path(name);
  const {
    code,
    cssText = '',
    dependencies = [],
  } = await transform(
    {
      cache,
      options: {
        filename,
        root: project.root,
        pluginOptions: {
          configFile: false,
          eval: { strategy },
          tagResolver: (source: string) => processors[source] ?? null,
        } as Partial<PluginOptions> as PluginOptions,
      },
    },
    readFileSync(filename, 'utf8'),
    resolveImport
  );

  return {
    code,
    cssText,
    // An import that was evaluated is recorded as it is written, one that was
    // resolved statically by its file.
    dependencies: dependencies.map((item) =>
      item.startsWith(project.root) ? relative(project.root, item) : item
    ),
  };
};

const style = (names: string, value: string) => dedent`
  import { css } from 'test-css-processor';
  import { ${names} } from './values';

  export const page = css\`content: ${value};\`;
`;

/** The declarations of the style in `entry.ts` and what the build depends on. */
const read = (
  values: string,
  strategy: EvalStrategy,
  entry = style('V', '${V}')
) =>
  withProject(
    { 'entry.ts': entry, 'values.ts': values },
    async (project: Project) => {
      const cache = new TransformCacheCollection();
      try {
        const { cssText, dependencies } = await build(project, strategy, cache);
        return { css: cssText.match(/\{(.*)\}/)?.[1], dependencies };
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );

const notStatic = "imported value isn't statically analyzable from ./values";

describe('process.env.NODE_ENV in a style beside a literal export', () => {
  const original = process.env.NODE_ENV;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = original;
    }
    warn.mockRestore();
  });

  it.each<EvalStrategy>(['hybrid', 'static'])(
    'is warned about when only the literal is read, with %s',
    async (strategy) => {
      const result = await read(
        dedent`
          import { css } from 'test-css-processor';

          export const V = 4;
          export const own = css\`color: \${process.env.NODE_ENV === 'production' ? 'red' : 'blue'};\`;
        `,
        strategy
      );

      expect(result).toEqual({
        css: 'content:4;',
        dependencies: ['values.ts'],
      });
      expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
        expect.stringMatching(
          /values\.ts:4:33: `process\.env\.NODE_ENV === 'production'` is computed as if/
        ),
      ]);
    }
  );
});

describe('a literal export that is changed later in its file', () => {
  const removed = "export const V = 'a';\ndelete V.foo;";
  const assigned = "export const V = 'a';\nV.foo = 1;";

  it('is evaluated with hybrid when a property is deleted', async () => {
    expect(await read(removed, 'hybrid')).toEqual({
      css: 'content:a;',
      dependencies: ['./values'],
    });
  });

  it('stops the build with hybrid when a property is assigned', async () => {
    await expect(read(assigned, 'hybrid')).rejects.toThrow(
      "Cannot create property 'foo' on string 'a'"
    );
  });

  it.each([
    ['deleted', removed],
    ['assigned', assigned],
  ])('stops the build with static when a property is %s', async (_, values) => {
    await expect(read(values, 'static')).rejects.toThrow(notStatic);
  });
});

describe('a literal export that is not a CSS value', () => {
  const mistake = (value: string) =>
    `The expression evaluated to '${value}', which is probably a mistake`;

  it.each<[string, EvalStrategy, string]>([
    ['1e999', 'hybrid', mistake('Infinity')],
    ['1e999', 'static', notStatic],
    ['null', 'hybrid', mistake('null')],
    ['null', 'static', mistake('null')],
    ['/a/g', 'hybrid', 'unsupported non-plain object (RegExp)'],
    ['/a/g', 'static', notStatic],
    ['10n', 'hybrid', mistake('10')],
    ['10n', 'static', notStatic],
  ])('stops the build: %s with %s', async (literal, strategy, message) => {
    await expect(
      read(`export const V = ${literal};`, strategy)
    ).rejects.toThrow(message);
  });
});

describe('an Object.assign export', () => {
  const entry = style('V', '${V.b}');

  it.each([
    ['as the value', "export const V = Object.assign({ a: 'x' }, { b: 'y' });"],
    [
      'after the declaration',
      "export const V = { a: 'x' };\nObject.assign(V, { b: 'y' });",
    ],
  ])('of a plain object is only evaluated: %s', async (_, values) => {
    expect(await read(values, 'hybrid', entry)).toEqual({
      css: 'content:y;',
      dependencies: ['./values'],
    });
    await expect(read(values, 'static', entry)).rejects.toThrow(notStatic);
  });

  const parts = dedent`
    import { styled } from 'test-styled-processor';

    const Part = styled.span\`color: blue;\`;
    const Base = styled.div\`color: red;\`;
  `;

  it.each<[string, EvalStrategy, string, string, string]>(
    (['hybrid', 'static'] as const).flatMap((strategy) => [
      [
        'the component',
        strategy,
        'export const V = Object.assign(Base, { Part });',
        'V',
        'red',
      ],
      [
        'a member that is added later',
        strategy,
        'Object.assign(Base, { Part });\nexport { Base as V };',
        'V.Part',
        'blue',
      ],
    ])
  )(
    'of a component gives %s with %s',
    async (_, strategy, exported, wrapped, color) => {
      const files: ProjectFiles = {
        'entry.ts': dedent`
          import { styled } from 'test-styled-processor';
          import { V } from './values';

          export const Page = styled(${wrapped})\`content: x;\`;
        `,
        'values.ts': `${parts}\n${exported}`,
      };

      await withProject(files, async (project) => {
        const cache = new TransformCacheCollection();
        try {
          const page = await build(project, strategy, cache);
          const values = await build(project, strategy, cache, 'values.ts');
          const className = values.cssText.match(
            new RegExp(`\\.(\\w+)\\{color:${color};\\}`)
          )?.[1];

          expect(className).toBeDefined();
          expect(page.cssText).toMatch(
            new RegExp(`^\\.\\w+\\.${className}\\{content:x;\\}`)
          );
          expect(page.dependencies).toEqual(['values.ts']);
        } finally {
          disposeEvalBroker(cache);
        }
      });
    }
  );
});

describe('an enum module', () => {
  const compiled = dedent`
    var E;
    (function (E) {
      E['A'] = 'a';
      E[E['B'] = 1] = 'B';
    })(E || (E = {}));
  `;
  const entry = style('V', '${V.A} ${V.B}');

  it.each<EvalStrategy>(['hybrid', 'static'])(
    'is resolved statically when it is compiled, with %s',
    async (strategy) => {
      expect(
        await read(`${compiled}\nexport { E as V };`, strategy, entry)
      ).toEqual({ css: 'content:a 1;', dependencies: ['values.ts'] });
    }
  );

  it('is only evaluated when it is written in TypeScript', async () => {
    const values = "export enum V { A = 'a', B = 1 }";

    expect(await read(values, 'hybrid', entry)).toEqual({
      css: 'content:a 1;',
      dependencies: ['./values'],
    });
    await expect(read(values, 'static', entry)).rejects.toThrow(notStatic);
  });

  it('is evaluated when it also exports a literal', async () => {
    const values = `${compiled}\nexport { E };\nexport const V = 'b';`;
    const both = style('E, V', '${E.A} ${V}');

    expect(await read(values, 'hybrid', both)).toEqual({
      css: 'content:a b;',
      dependencies: ['./values', 'values.ts'],
    });
    await expect(read(values, 'static', both)).rejects.toThrow(notStatic);
  });

  it('does not hide that an export is missing', async () => {
    const values = `${compiled}\nexport { E };`;

    await expect(read(values, 'hybrid')).rejects.toThrow(
      "does not provide an export named 'V'"
    );
    await expect(read(values, 'static')).rejects.toThrow(notStatic);
  });
});

describe.each<EvalStrategy>(['hybrid', 'execute'])(
  'an export that is edited between builds with one cache, with %s',
  (strategy) => {
    it('goes from a literal to a class and back', async () => {
      const files: ProjectFiles = {
        'double.ts': 'export const double = (n: number) => n * 2;',
        'entry.ts': dedent`
          import { css } from 'test-css-processor';
          import { V } from './values';
          import { double } from './double';

          const width = double(2);
          export const page = css\`.\${V} { width: \${width}px; }\`;
        `,
        'values.ts': '',
      };

      await withProject(files, async (project) => {
        const cache = new TransformCacheCollection();
        const edit = async (values: string) => {
          writeFileSync(project.path('values.ts'), values);
          cache.invalidateForFile(project.path('values.ts'));
          const { code, cssText } = await build(project, strategy, cache);
          return {
            loaded: code.includes("import './values'"),
            selector: cssText.match(/^\.\w+ \.(\w+)\{width:4px;\}/)?.[1],
          };
        };

        try {
          expect(await edit("export const V = 'first';")).toEqual({
            loaded: false,
            selector: 'first',
          });

          const styled = await edit(dedent`
            import { css } from 'test-css-processor';

            export const V = css\`color: green;\`;
          `);
          const { cssText } = await build(
            project,
            strategy,
            cache,
            'values.ts'
          );
          expect(styled.loaded).toBe(true);
          expect(cssText).toContain(`.${styled.selector}{color:green;}`);

          expect(await edit("export const V = 'second';")).toEqual({
            loaded: false,
            selector: 'second',
          });
        } finally {
          disposeEvalBroker(cache);
        }
      });
    });
  }
);
