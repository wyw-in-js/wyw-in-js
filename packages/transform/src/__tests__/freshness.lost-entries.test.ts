/**
 * Freshness of the readers of a module that lost its entries and was published
 * again with fewer imports, by a module that reads less through it: the new
 * publication no longer leads the older readers to the file that changed.
 */
import { expectScenario } from './__utils__/freshness/expectScenario';
import {
  fromCache,
  runtimeValue,
  styled,
} from './__utils__/freshness/scenarios/sources';
import type {
  FreshnessScenario,
  Step,
  StepExpectation,
} from './__utils__/freshness/types';

const TIMEOUT = 60_000;

const ownCode = (name: string) =>
  `const double = (n) => n * 2;\nexport const ${name} = [1, 2].map(double);\n`;

const valueOf = (name: string, width: number) =>
  `${runtimeValue(name, `${width}px`)}// ${name}\n`;

/** `top.ts` re-exports `a` of `shared.ts`, which re-exports `a` and `b`. */
const files = {
  'a.ts': valueOf('a', 1),
  'b.ts': valueOf('b', 1),
  'c.ts': valueOf('c', 1),
  'shared.ts': "export { a } from './a';\nexport { b } from './b';\n",
  'top.ts': `export { a } from './shared';\nexport { c } from './c';\n${ownCode(
    'topOwn'
  )}`,
  'other.ts': `import { a, b } from './shared';\nexport { a, b };\n${ownCode(
    'otherOwn'
  )}`,
  'readsA.ts': styled(["import { a } from './shared';"], 'width: ${a};'),
  'readsB.ts': styled(["import { b } from './shared';"], 'height: ${b};'),
  'readsBOfOther.ts': styled(["import { b } from './other';"], 'top: ${b};'),
  'readsTop.ts': styled(
    ["import { a, c } from './top';"],
    'margin: ${a} ${c};'
  ),
  'readsCOfTop.ts': styled(["import { c } from './top';"], 'right: ${c};'),
};

/** `shared.ts` with code of its own, which keeps the imports of its readers. */
const mixed = {
  ...files,
  'shared.ts': `${files['shared.ts']}${ownCode('sharedOwn')}`,
};

/** `shared.ts` with a value of its own; no reader asks for `a` or `b`. */
const withOwnValue = {
  ...files,
  'shared.ts': `${files['shared.ts']}${valueOf('own', 1)}`,
  'readsOwn.ts': styled(["import { own } from './shared';"], 'left: ${own};'),
};

/** `shared.ts` and `top.ts` only re-export, `shared.ts` through `export *`. */
const onlyReexports = {
  ...files,
  'shared.ts': "export * from './a';\nexport * from './b';\n",
  'top.ts': "export { a } from './shared';\nexport { c } from './c';\n",
  'readsAOfTop.ts': styled(["import { a } from './top';"], 'bottom: ${a};'),
};

const build = (file: string, css: string, work?: StepExpectation): Step => ({
  do: 'transform',
  calls: [{ file }],
  expect: { css: { [file]: [css] }, ...work },
});

/** What a rebuild of the reader does after an edit of `a.ts`. */
const rebuiltReadsA = {
  prepared: ['a.ts', 'readsA.ts', 'shared.ts'],
  evaluated: ['a.ts', 'readsA.ts', 'shared.ts'],
};

const rebuiltReadsTop = {
  prepared: ['a.ts', 'readsTop.ts', 'top.ts'],
  evaluated: ['a.ts', 'readsTop.ts', 'shared.ts', 'top.ts'],
};

const edit = (name: 'a' | 'b', width: number): Step => ({
  do: 'write',
  files: { [`${name}.ts`]: valueOf(name, width) },
});

const invalidateShared: Step = { do: 'invalidate', files: ['shared.ts'] };

const scenarios: Pick<FreshnessScenario, 'files' | 'id' | 'steps' | 'title'>[] =
  [
    {
      id: 'lost-by-a-change-below',
      title:
        'a file below the module changed, a reader of the rest comes first',
      files: mixed,
      steps: [
        build('readsA.ts', 'width:1px;'),
        build('readsB.ts', 'height:1px;'),
        edit('a', 2),
        build('readsB.ts', 'height:1px;'),
        build('readsA.ts', 'width:2px;', rebuiltReadsA),
        build('readsA.ts', 'width:2px;', fromCache),
      ],
    },
    {
      id: 'lost-by-invalidation',
      title: 'invalidateForFile of the module, then an edit below it',
      files: mixed,
      steps: [
        build('readsA.ts', 'width:1px;'),
        invalidateShared,
        build('readsB.ts', 'height:1px;'),
        edit('a', 2),
        build('readsA.ts', 'width:2px;', rebuiltReadsA),
      ],
    },
    {
      id: 'lost-by-invalidation-twice',
      title: 'a second invalidateForFile, when fewer imports are left to lose',
      files: mixed,
      steps: [
        build('readsA.ts', 'width:1px;'),
        invalidateShared,
        build('readsB.ts', 'height:1px;'),
        invalidateShared,
        build('readsB.ts', 'height:1px;', fromCache),
        edit('a', 2),
        build('readsA.ts', 'width:2px;', rebuiltReadsA),
      ],
    },
    {
      id: 'lost-by-a-change-below-then-by-invalidation',
      title:
        'an edit below the module, then one more and invalidateForFile of it',
      files,
      steps: [
        build('readsBOfOther.ts', 'top:1px;'),
        // The change recorded for this edit must not hide the later loss.
        edit('a', 2),
        build('readsTop.ts', 'margin:2px 1px;'),
        edit('a', 3),
        invalidateShared,
        build('readsTop.ts', 'margin:3px 1px;', rebuiltReadsTop),
      ],
    },
    {
      id: 'lost-by-invalidation-after-an-own-change',
      title:
        'an edit of the module, then an edit below it and invalidateForFile',
      files,
      steps: [
        build('readsBOfOther.ts', 'top:1px;'),
        {
          do: 'write',
          files: { 'shared.ts': `${files['shared.ts']}// edited\n` },
        },
        build('readsTop.ts', 'margin:1px 1px;'),
        edit('a', 2),
        invalidateShared,
        build('readsTop.ts', 'margin:2px 1px;', rebuiltReadsTop),
      ],
    },
    {
      id: 'lost-at-two-levels-by-a-change-below',
      title:
        'an edit two levels below, a reader of the rest of the upper module ' +
        'comes first',
      files,
      steps: [
        build('readsTop.ts', 'margin:1px 1px;'),
        edit('a', 2),
        // Publishes top.ts again, without an edge to shared.ts.
        build('readsCOfTop.ts', 'right:1px;'),
        build('readsTop.ts', 'margin:2px 1px;'),
      ],
    },
    {
      id: 'changed-below-a-module-known-by-its-exports',
      title: 'an edit two levels below, then a new reader of the upper module',
      files: onlyReexports,
      steps: [
        build('readsTop.ts', 'margin:1px 1px;'),
        // The repeated build resets the cache, a known bug (see barrels.ts).
        // After it only the export list of top.ts is kept, without its entry.
        build('readsTop.ts', 'margin:1px 1px;', { reset: 'recovery' }),
        build('readsB.ts', 'height:1px;'),
        edit('a', 2),
        build('readsAOfTop.ts', 'bottom:2px;'),
      ],
    },
    {
      id: 'nothing-lost-by-invalidation',
      title: 'invalidateForFile of a module whose re-exports nobody reads',
      files: withOwnValue,
      steps: [
        build('readsOwn.ts', 'left:1px;'),
        invalidateShared,
        build('readsOwn.ts', 'left:1px;', fromCache),
        invalidateShared,
        build('readsOwn.ts', 'left:1px;', fromCache),
      ],
    },
  ];

describe.each(['hybrid', 'execute'] as const)(
  'freshness of the readers of a module that lost its entries, eval: %s',
  (strategy) => {
    it.each(scenarios)(
      '$id: $title',
      async (scenario) => {
        await expectScenario({
          refs: [],
          sessions: { default: { pluginOptions: { eval: { strategy } } } },
          ...scenario,
        });
      },
      TIMEOUT
    );
  }
);
