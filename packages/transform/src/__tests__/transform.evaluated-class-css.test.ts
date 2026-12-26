import { readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { EvalStrategy, PluginOptions } from '../types';

import { withProject } from './__utils__/project';
import type { ProjectFiles } from './__utils__/project';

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

const styles = dedent`
  import { css } from 'test-css-processor';

  export const size = 4;
  export const double = (n) => n * 2;
  export const box = css\`color: blue;\`;
`;

const files: ProjectFiles = {
  'a.js': styles,
  'box.js': styles,
  'constants.js': 'export const size = 4;\nexport const double = (n) => n * 2;',
  'index.js': "export { box, double } from './box';",
};

const run = (lines: string[], strategy: EvalStrategy) =>
  withProject(
    {
      ...files,
      'entry.js': ["import { css } from 'test-css-processor';", ...lines].join(
        '\n'
      ),
    },
    async (project) => {
      const cache = new TransformCacheCollection();
      const filename = project.path('entry.js');

      try {
        const { code, cssText } = await transform(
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
          async (what: string, importer: string) =>
            processors[what] ?? `${resolve(dirname(importer), what)}.js`
        );

        return {
          cssText: cssText ?? '',
          loaded: [...code.matchAll(/^import .*?'(\.[^']*)';?$/gm)].map(
            ([, source]) => source
          ),
        };
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );

describe.each<EvalStrategy>(['hybrid', 'execute'])(
  'the CSS of a class that a style uses, with %s evaluation',
  (strategy) => {
    it.each([
      [
        'a function called for a constant',
        "import { box, size } from './box';",
        'function twice() { return size * 2; }',
        'const width = twice();',
        'export const page = css`.${box} { width: ${width}px; }`;',
      ],
      [
        'an arrow function called for a constant',
        "import { box, size } from './box';",
        'const twice = () => size * 2;',
        'const width = twice();',
        'export const page = css`.${box} { width: ${width}px; }`;',
      ],
      [
        'an imported function called for a constant',
        "import { box, double } from './box';",
        'const width = double(2);',
        'export const page = css`.${box} { width: ${width}px; }`;',
      ],
      [
        'the class in another rule',
        "import { box, double } from './box';",
        'const width = double(2);',
        'export const narrow = css`width: ${width}px;`;',
        'export const page = css`.${box} { color: red; }`;',
      ],
      [
        'one expression with a class and a call',
        "import { box, double } from './box';",
        'export const page = css`${`.${box} .w${double(2)}`} { color: red; }`;',
      ],
      [
        'a namespace',
        "import * as styles from './box';",
        'const width = styles.double(2);',
        'export const page = css`.${styles.box} { width: ${width}px; }`;',
      ],
      [
        'a namespace read by a string',
        "import * as styles from './box';",
        'const width = styles.double(2);',
        "export const page = css`.${styles['box']} { width: ${width}px; }`;",
      ],
    ])('is loaded: %s', async (_, ...lines) => {
      const { cssText, loaded } = await run(lines, strategy);

      expect(cssText).toMatch(/\.\w+ \.\w+/);
      expect(loaded).toEqual(['./box']);
    });

    it.each([
      ['a constant', 'const get = box;', '.${get}'],
      ['an object', 'const own = { box, a: 1 };', '.${own.box}'],
      ['an arrow function', 'const get = () => box;', '.${get()}'],
      ['a function', 'function get() { return box; }', '.${get()}'],
      [
        'a function that calls itself',
        'const get = (n) => (n ? get(n - 1) : box);',
        '.${get(2)}',
      ],
      ['an array', 'const all = [box];', '${all.map((x) => `.${x}`).join()}'],
    ])('is loaded when it goes through %s', async (_, line, selector) => {
      const { loaded } = await run(
        [
          "import { box } from './box';",
          line,
          `export const page = css\`${selector} { color: red; }\`;`,
        ],
        strategy
      );

      expect(loaded).toEqual(['./box']);
    });

    it('is loaded through a file that exports it again', async () => {
      const { loaded } = await run(
        [
          "import { box, double } from './index';",
          'const width = double(2);',
          'export const page = css`.${box} { width: ${width}px; }`;',
        ],
        strategy
      );

      expect(loaded).toEqual(['./index']);
    });

    it.each([
      [
        ['./box', './a'],
        'export const first = css`.${box} { width: ${width}px; }`;',
        'export const second = css`.${a} { color: red; }`;',
      ],
      [
        ['./a', './box'],
        'export const first = css`.${a} { color: red; }`;',
        'export const second = css`.${box} { width: ${width}px; }`;',
      ],
    ])('is loaded in the order of the styles: %j', async (order, ...rules) => {
      const { loaded } = await run(
        [
          "import { box, double } from './box';",
          "import { box as a } from './a';",
          'const width = double(2);',
          ...rules,
        ],
        strategy
      );

      expect(loaded).toEqual(order);
    });

    it.each([
      [
        'only a value is used',
        "import { double } from './box';",
        'const width = double(2);',
      ],
      [
        'a parameter has the name of the class',
        "import { box, double } from './box';",
        'const same = (box) => box;',
        'const width = same(double(2));',
      ],
      [
        'a local has the name of the class',
        "import { box, double } from './box';",
        'const same = (n) => { const box = n; return box; };',
        'const width = same(double(2));',
      ],
      [
        'the file has no CSS',
        "import { double } from './constants';",
        'const width = double(2);',
      ],
    ])('is not loaded when %s', async (_, ...lines) => {
      const { cssText, loaded } = await run(
        [...lines, 'export const page = css`width: ${width}px;`;'],
        strategy
      );

      expect(cssText).toContain('width:4px');
      expect(loaded).toEqual([]);
    });
  }
);

it('does not read the imports of a callback', async () => {
  const { cssText } = await run(
    [
      "import { styled } from 'test-styled-processor';",
      "import { gap } from './made-by-a-plugin';",
      "import { double } from './constants';",
      'const width = double(2);',
      'const left = (props) => props.level * gap;',
      'export const Page = styled.div`width: ${width}px; left: ${left}px;`;',
    ],
    'hybrid'
  );

  expect(cssText).toContain('width:4px');
});
