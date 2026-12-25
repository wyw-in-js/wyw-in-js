import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { transform } from '../transform';

import { withProject, type Project } from './__utils__/project';

const processorFile = join(
  __dirname,
  '__fixtures__',
  'test-styled-processor.js'
);

// The dev server gives the plugin the source after React Fast Refresh has been
// applied to it, while an imported file that was not requested yet is read
// from the disk without it.
const refreshed = (component: string) => dedent`
  import { observer } from 'mobx-react-lite';
  import { forwardRef, memo, useState } from 'react';
  import { jsxDEV as _jsxDEV } from 'react/jsx-dev-runtime';
  import { styled } from 'test-styled-processor';
  var _s = $RefreshSig$();
  ${component}
  _c2 = Inner;
  export const Box = styled('div')\`
    color: red;
  \`;
  _c3 = Box;
  var _c, _c2, _c3;
  $RefreshReg$(_c, "Inner$observer");
  $RefreshReg$(_c2, "Inner");
  $RefreshReg$(_c3, "Box");
`;

const withHook = dedent`
  _s(({ className }) => {
    _s();
    useState(0);
    return _jsxDEV('i', { className }, void 0, false, void 0, this);
  }, "useState{}", false, function() {
    return [useState];
  })
`;
const plain = `({ className }) => _jsxDEV('i', { className }, void 0, false, void 0, this)`;
const signed = (expression: string) =>
  `_s(${expression}, "useState{}", false, function() { return [useState]; })`;

const components: Record<string, string> = {
  'observer without hooks': `export const Inner = observer(_c = ${plain});`,
  'observer with a hook': `export const Inner = ${signed(
    `observer(_c = ${withHook})`
  )};`,
  'memo with a hook': `export const Inner = ${signed(
    `memo(_c = ${withHook})`
  )};`,
  'observer of forwardRef with a hook': `export const Inner = ${signed(
    `observer(_c = ${signed(`forwardRef(_c0 = ${withHook})`)})`
  )};`,
  'a separate export': `const Inner = ${signed(
    `observer(_c = ${withHook})`
  )};\nexport { Inner };`,
};

const outer = dedent`
  import { styled } from 'test-styled-processor';
  import { Inner } from './inner.js';

  export const Outer = styled(Inner)\`
    color: blue;
  \`;
`;

const source = dedent`
  import { observer } from 'mobx-react-lite';
  import { useState } from 'react';
  import { jsx as _jsx } from 'react/jsx-runtime';
  import { styled } from 'test-styled-processor';

  export const Inner = observer(({ className }) => {
    useState(0);
    return _jsx('i', { className });
  });
  export const Box = styled('div')\`
    color: red;
  \`;
`;

const resolveImport = async (what: string, importer: string) => {
  if (what === 'test-styled-processor') {
    return processorFile;
  }

  return what.startsWith('.') ? resolve(dirname(importer), what) : null;
};

const run = (
  project: Project,
  cache: TransformCacheCollection,
  file: string,
  code: string,
  strategy: 'execute' | 'hybrid' | 'static' = 'static'
) =>
  transform(
    {
      cache,
      options: {
        filename: project.path(file),
        root: project.root,
        pluginOptions: {
          configFile: false,
          eval: { strategy },
          tagResolver: (from, tag) =>
            from === 'test-styled-processor' && tag === 'styled'
              ? processorFile
              : null,
        },
      },
    },
    code,
    resolveImport
  );

describe('components after React Fast Refresh', () => {
  Object.entries(components).forEach(([name, component]) => {
    it(`wraps ${name}`, async () => {
      await withProject(
        { 'inner.js': refreshed(component) },
        async (project) => {
          const result = await run(
            project,
            new TransformCacheCollection(),
            'outer.js',
            outer
          );

          expect(result.cssText).toContain('color:blue');
        }
      );
    });
  });

  it.each([
    ['the wrapped component', ['inner.js', 'outer.js']],
    ['the wrapping component', ['outer.js', 'inner.js']],
  ])('does not depend on the order: %s first', async (_, order) => {
    await withProject({ 'inner.js': source }, async (project) => {
      const cache = new TransformCacheCollection();
      const code: Record<string, string> = {
        'inner.js': refreshed(components['observer with a hook']),
        'outer.js': outer,
      };
      const css: string[] = [];
      for (const file of order) {
        // eslint-disable-next-line no-await-in-loop
        const result = await run(project, cache, file, code[file]);
        css.push(result.cssText ?? '');
      }

      expect(css.join('')).toContain('color:red');
      expect(css.join('')).toContain('color:blue');
    });
  });

  it.each([
    ['execute', 'card.js'],
    ['execute', 'page.js'],
    ['hybrid', 'card.js'],
    ['hybrid', 'page.js'],
  ] as const)(
    'keeps the members of a component with a hook: %s, %s first',
    async (strategy, first) => {
      const card = (before: string, call: string, after: string) => dedent`
        import { styled } from 'test-styled-processor';
        ${before}
        export const Card = () => { ${call} return null; };
        ${after}
        Card.Title = styled('h1')\`color: red;\`;
      `;
      const page = dedent`
        import { styled } from 'test-styled-processor';
        import { Card } from './card.js';
        export const Page = styled('div')\`\${Card.Title} { color: blue; }\`;
      `;

      await withProject({ 'card.js': card('', '', '') }, async (project) => {
        const cache = new TransformCacheCollection();
        if (first === 'card.js') {
          await run(
            project,
            cache,
            'card.js',
            card(
              'var _s = $RefreshSig$();',
              '_s();',
              "_s(Card, 'useState{}');"
            ),
            strategy
          );
        }
        const result = await run(project, cache, 'page.js', page, strategy);

        expect(result.cssText).toContain('color:blue');
      });
    }
  );

  it.each(['execute', 'hybrid', 'static'] as const)(
    'wraps a memo component with a hook of the same file: %s',
    async (strategy) => {
      await withProject({}, async (project) => {
        const result = await run(
          project,
          new TransformCacheCollection(),
          'inner.js',
          `${refreshed(components['memo with a hook'])}
          export const Outer = styled(Inner)\`color: blue;\`;`,
          strategy
        );

        expect(result.cssText).toContain('color:blue');
      });
    }
  );

  it('still refuses a wrapper that is not a refresh signature', async () => {
    await withProject(
      {
        'inner.js': dedent`
          import { wrap } from './wrap.js';
          const _s = wrap();
          export const Inner = _s(() => null, 'signature');
        `,
        'wrap.js': 'export const wrap = () => (value) => value;',
      },
      async (project) => {
        await expect(
          run(project, new TransformCacheCollection(), 'outer.js', outer)
        ).rejects.toThrow('cannot fall back to the build-time evaluator');
      }
    );
  });
});
