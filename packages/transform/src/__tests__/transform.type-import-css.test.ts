import { readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { EvalStrategy, PluginOptions } from '../types';
import { stripTypesAndJsxWithOxc } from '../utils/oxcEmit';

import { withProject } from './__utils__/project';
import type { ProjectFiles } from './__utils__/project';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const styles = (color: string) => dedent`
  import { css } from 'test-css-processor';

  export interface Props { wide?: boolean }
  export const size = 4;
  export const render = () => 'box';
  export const box = css\`color: ${color};\`;
  export const frame = css\`border-color: ${color};\`;
  export default box;
`;

const files: ProjectFiles = {
  'a.ts': styles('red'),
  'box.ts': styles('blue'),
  'constants.ts': dedent`
    export interface Props { wide?: boolean }
    export const size = 4;
  `,
  'z.ts': styles('green'),
};

const run = (
  lines: string[],
  { entry = 'entry.ts', strategy = 'hybrid' as EvalStrategy } = {}
) =>
  withProject(
    {
      ...files,
      [entry]: ["import { css } from 'test-css-processor';", ...lines].join(
        '\n'
      ),
    },
    async (project) => {
      const cache = new TransformCacheCollection();
      const filename = project.path(entry);

      try {
        const { code } = await transform(
          {
            cache,
            options: {
              filename,
              root: project.root,
              pluginOptions: {
                configFile: false,
                eval: { strategy },
                tagResolver: (source: string, tag: string) =>
                  source === 'test-css-processor' && tag === 'css'
                    ? processorFile
                    : null,
              } as Partial<PluginOptions> as PluginOptions,
            },
          },
          readFileSync(filename, 'utf8'),
          async (what: string, importer: string) => {
            if (what === 'test-css-processor') {
              return processorFile;
            }

            return what.startsWith('.')
              ? `${resolve(dirname(importer), what)}.ts`
              : null;
          }
        );

        // What a bundler loads after it has removed the types.
        const loaded = [
          ...stripTypesAndJsxWithOxc(code, filename).code.matchAll(
            /^import .*?["'](\.\/[^"']+)["']/gm
          ),
        ].map((match) => match[1]);

        return { code, loaded };
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );

const useBox = 'export const className = css`.${box} { color: black; }`;';
const useProps = 'export const wide = (props: Props) => props.wide;';

describe('an import that loads the CSS of another file', () => {
  it.each<EvalStrategy>(['hybrid', 'execute', 'static'])(
    'stays next to the types of the same file (%s)',
    async (strategy) => {
      const { code, loaded } = await run(
        ["import { box, type Props } from './box';", useProps, useBox],
        { strategy }
      );

      expect(code).toContain(
        "import './box';\nimport { type Props } from './box';"
      );
      expect(loaded).toEqual(['./box']);
    }
  );

  it.each([
    ['a type before it', "import { type Props, box } from './box';", useProps],
    ['a default import', "import box, { type Props } from './box';", useProps],
    ['an unmarked type', "import { box, Props } from './box';", useProps],
    [
      'an unmarked type that is exported',
      "import { box, Props } from './box';",
      'export type { Props };',
    ],
    [
      'a name that nothing reads',
      "import { box, render } from './box';",
      'export {};',
    ],
    [
      'its own type',
      "import { box } from './box';",
      'export type Box = typeof box;',
    ],
    [
      'a parameter with its name',
      "import { box } from './box';",
      'export const twice = ({ box }: { box: number }) => box * 2;',
    ],
    [
      'an export with its name',
      "import { box } from './box';",
      'const other = 1;\nexport { other as box };',
    ],
  ])('stays next to %s', async (_, importLine, typeLine) => {
    const { loaded } = await run([importLine, typeLine, useBox]);

    expect(loaded).toEqual(['./box']);
  });

  it('stays next to the types of a namespace', async () => {
    const { loaded } = await run([
      "import * as boxes from './box';",
      'export const wide = (props: boxes.Props) => props.wide;',
      'export const className = css`.${boxes.box} { color: black; }`;',
    ]);

    expect(loaded).toEqual(['./box']);
  });

  it.each([
    ['', "import { box, type Props } from './box';"],
    [' next to a tag with its name', "import { box } from './box';"],
  ])('stays in a .tsx file%s', async (_, importLine) => {
    const { loaded } = await run(
      [
        importLine,
        'export const Box = (props: { wide?: boolean }) => <box {...props} />;',
        useBox,
      ],
      { entry: 'entry.tsx' }
    );

    expect(loaded).toEqual(['./box']);
  });

  it('is not added when a component of the file is used', async () => {
    const { code } = await run(
      [
        "import { box, render as Render, type Props } from './box';",
        'export const Box = (props: Props) => <Render {...props} />;',
        useBox,
      ],
      { entry: 'entry.tsx' }
    );

    expect(code).not.toContain("import './box';");
  });

  it('is written once for several names and several imports', async () => {
    const { code } = await run([
      "import { box, type Props } from './box';",
      "import { frame, type Props as FrameProps } from './box';",
      'export const wide = (props: Props & FrameProps) => props.wide;',
      'export const className = css`.${box}, .${frame} { color: black; }`;',
    ]);

    expect(code.match(/import '\.\/box';/g)).toHaveLength(1);
  });

  it('keeps its place among the others', async () => {
    const { loaded } = await run([
      "import { box as a, type Props as A } from './a';",
      "import { box } from './box';",
      "import { box as z, type Props as Z } from './z';",
      'export const wide = (props: A & Z) => props.wide;',
      'export const className = css`.${a}, .${box}, .${z} { color: black; }`;',
    ]);

    expect(loaded).toEqual(['./a', './box', './z']);
  });

  it('keeps its place below an import of a type of the same file', async () => {
    const { loaded } = await run([
      "import type { Props } from './box';",
      "import { box as a } from './a';",
      "import { box, type Props as BoxProps } from './box';",
      'export const wide = (props: Props & BoxProps) => props.wide;',
      'export const className = css`.${a}, .${box} { color: black; }`;',
    ]);

    expect(loaded).toEqual(['./a', './box']);
  });

  it('keeps its place when its own import goes in two passes', async () => {
    const { loaded } = await run([
      "import type { Props } from './box';",
      "import { box as a } from './a';",
      "import { box, size } from './box';",
      'export const isWide = (props: Props) => props.wide;',
      // `one` keeps `size` in use for one more pass of the cleanup.
      'const width = size, one = 1;',
      'const wider = width + one;',
      'export const wide = css`width: ${wider}px;`;',
      'export const className = css`.${a}, .${box} { color: black; }`;',
    ]);

    expect(loaded).toEqual(['./a', './box']);
  });

  it.each([
    ['one import', "import { box, size } from './box';"],
    [
      'two imports',
      "import { box } from './box';\nimport { size } from './box';",
    ],
    [
      'an import with a type',
      "import { box, size, type Props } from './box';\nexport type { Props };",
    ],
  ])('stays when the names of %s go one after another', async (_, line) => {
    const { code, loaded } = await run([
      line,
      // `one` keeps `size` in use for one more pass of the cleanup.
      'const width = size, one = 1;',
      'const wider = width + one;',
      'export const wide = css`width: ${wider}px;`;',
      useBox,
    ]);

    expect(code).not.toContain('size');
    expect(loaded).toEqual(['./box']);
  });

  it.each([
    [
      'a value stays',
      [
        "import { box, render, type Props } from './box';",
        'export const show = (props: Props) => props.wide && render();',
        useBox,
      ],
    ],
    [
      'another import of the file stays',
      [
        "import { box, type Props } from './box';",
        "import { render } from './box';",
        'export const show = (props: Props) => props.wide && render();',
        useBox,
      ],
    ],
    [
      'the file is loaded already',
      [
        "import './box';",
        "import { box, type Props } from './box';",
        useProps,
        useBox,
      ],
    ],
  ])('is not added when %s', async (_, lines) => {
    const { code, loaded } = await run(lines);

    expect(loaded).toEqual(['./box']);
    expect(code.match(/import '\.\/box';/g)?.length ?? 0).toBe(
      lines[0] === "import './box';" ? 1 : 0
    );
  });

  it('is not added for a file without CSS', async () => {
    const { loaded } = await run([
      "import { size, type Props } from './constants';",
      useProps,
      'export const className = css`width: ${size}px;`;',
    ]);

    expect(loaded).toEqual([]);
  });

  it('is not added next to an unused name in JavaScript, which keeps it', async () => {
    const { code } = await run(
      ["import { box, render } from './box';", useBox],
      { entry: 'entry.js' }
    );

    expect(code).toContain("import { render } from './box';");
    expect(code).not.toContain("import './box';");
  });
});
