import type { FreshnessScenario, Step, StepExpectation } from '../types';

import { runtimeValue, styled } from './sources';

/** The same scenario with both strategies that evaluate runtime values. */
const withEachStrategy = (scenario: FreshnessScenario): FreshnessScenario[] =>
  (['hybrid', 'execute'] as const).map((strategy) => ({
    ...scenario,
    id: strategy === 'hybrid' ? scenario.id : `${scenario.id}-${strategy}`,
    title: `${scenario.title} (${strategy})`,
    sessions: { default: { pluginOptions: { eval: { strategy } } } },
  }));

const firstRoot = (name: string, from: string): string =>
  styled([`import { ${name} } from '${from}';`], `color: \${${name}};`);

const newRoot = (name: string, from: string): string =>
  styled([`import { ${name} } from '${from}';`], `background: \${${name}};`);

/** a.ts reads `tone` from leaf.ts; b.ts and its barrel come with the edit. */
const leafProject = {
  'a.ts': firstRoot('tone', './leaf'),
  'leaf.ts': runtimeValue('tone', 'blue'),
};

const editBehindBarrel = (barrel: string): Record<string, string> => ({
  'leaf.ts': runtimeValue('tone', 'red'),
  'barrel.ts': barrel,
  'b.ts': newRoot('tone', './barrel'),
});

const editBehindStar = editBehindBarrel("export * from './leaf';\n");

/**
 * a.ts reads `tone` through barrel.ts. The edit is of the barrel itself: it
 * defines `tone` instead of re-exporting it. b.ts reads it from the barrel too.
 */
const barrelProject = {
  'a.ts': firstRoot('tone', './barrel'),
  'barrel.ts': "export * from './leaf';\n",
  'leaf.ts': runtimeValue('tone', 'blue'),
};

const editOfBarrel = {
  'barrel.ts': runtimeValue('tone', 'red'),
  'b.ts': newRoot('tone', './barrel'),
};

const coldBarrelBuild: Step = {
  do: 'transform',
  calls: [{ file: 'a.ts' }],
  expect: {
    css: { 'a.ts': ['color:blue;'] },
    prepared: ['a.ts', 'leaf.ts'],
    evaluated: ['a.ts', 'barrel.ts', 'leaf.ts'],
  },
};

/**
 * mixed.ts has an export of its own, `size`, and re-exports `tone` of leaf.ts
 * by name. a.ts reads `tone` from it, b.ts and the new root c.ts read `size`.
 */
const mixedModuleProject = {
  'a.ts': firstRoot('tone', './mixed'),
  'b.ts': firstRoot('size', './mixed'),
  'mixed.ts': `${runtimeValue(
    'size',
    'green'
  )}export { tone } from './leaf';\n`,
  'leaf.ts': runtimeValue('tone', 'blue'),
};

const localModule = (size: string): string =>
  `${runtimeValue('size', size)}export * from './deep';\n`;

/**
 * a.ts reads `size` from local.ts. The edit adds b.ts, which reads it through
 * barrel.ts and mid.ts. The export list of mid.ts is not known in full: it has
 * a side effect and re-exports a file that is not processed.
 */
const incompleteStarProject = {
  'a.ts': firstRoot('size', './local'),
  'local.ts': localModule('blue'),
  'deep.ts': runtimeValue('depth', 'deep'),
  'data.json': '{ "unused": 1 }\n',
};

const editBehindIncompleteStar = {
  'local.ts': localModule('red'),
  'barrel.ts': "export * from './mid';\n",
  'mid.ts': [
    "console.log('mid');",
    "export * from './local';",
    "export * from './data.json';",
    '',
  ].join('\n'),
  'b.ts': newRoot('size', './barrel'),
};

const transformRoot = (file: string, expect: StepExpectation): Step => ({
  do: 'transform',
  calls: [{ file }],
  expect,
});

const coldBuild = (...dependencies: string[]): Step =>
  transformRoot('a.ts', {
    css: { 'a.ts': ['color:blue;'] },
    prepared: ['a.ts', ...dependencies],
    evaluated: ['a.ts', ...dependencies],
  });

const firstRootRebuilt: StepExpectation = {
  css: { 'a.ts': ['color:red;'] },
  prepared: ['a.ts'],
  evaluated: ['a.ts'],
};

const scenarios: FreshnessScenario[] = [
  {
    id: 'new-root-direct-import-after-invalidation',
    title: 'edit and invalidateForFile of a leaf, a new root imports it first',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      {
        do: 'write',
        files: {
          'leaf.ts': runtimeValue('tone', 'red'),
          'b.ts': newRoot('tone', './leaf'),
        },
      },
      { do: 'invalidate', files: ['leaf.ts'] },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'leaf.ts'],
        evaluated: ['b.ts', 'leaf.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-named-barrel-after-invalidation',
    title:
      'edit and invalidateForFile of a leaf, a new root reaches it first ' +
      'through a named re-export',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      {
        do: 'write',
        files: editBehindBarrel("export { tone } from './leaf';\n"),
      },
      { do: 'invalidate', files: ['leaf.ts'] },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'leaf.ts'],
        evaluated: ['b.ts', 'barrel.ts', 'leaf.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-star-barrel-after-edit',
    title: 'edit of a leaf, a new root reaches it first through `export *`',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      { do: 'write', files: editBehindStar },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'leaf.ts'],
        evaluated: ['b.ts', 'barrel.ts', 'leaf.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-star-barrel-after-invalidation',
    title:
      'edit and invalidateForFile of a leaf, a new root reaches it first ' +
      'through `export *`',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      { do: 'write', files: editBehindStar },
      { do: 'invalidate', files: ['leaf.ts'] },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'leaf.ts'],
        evaluated: ['b.ts', 'barrel.ts', 'leaf.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-incomplete-star-after-edit',
    title:
      'edit of a module, a new root reaches it first through an `export *` ' +
      'chain that is not known in full',
    refs: [],
    files: incompleteStarProject,
    steps: [
      coldBuild('deep.ts', 'local.ts'),
      { do: 'write', files: editBehindIncompleteStar },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'barrel.ts', 'local.ts', 'mid.ts'],
        evaluated: ['b.ts', 'barrel.ts', 'data.json', 'local.ts', 'mid.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-incomplete-star-after-invalidation',
    title:
      'edit and invalidateForFile of a module, a new root reaches it first ' +
      'through an `export *` chain that is not known in full',
    refs: [],
    files: incompleteStarProject,
    steps: [
      coldBuild('deep.ts', 'local.ts'),
      { do: 'write', files: editBehindIncompleteStar },
      { do: 'invalidate', files: ['local.ts'] },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'barrel.ts', 'local.ts', 'mid.ts'],
        evaluated: ['b.ts', 'barrel.ts', 'data.json', 'local.ts', 'mid.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'first-root-while-new-root-waits-for-eval',
    title:
      'edit of a leaf, the first root is rebuilt while a new root behind ' +
      '`export *` waits for eval',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      { do: 'write', files: editBehindStar },
      {
        do: 'start',
        id: 'b',
        call: { file: 'b.ts' },
        hold: { at: 'eval' },
      },
      {
        do: 'transform',
        calls: [{ file: 'a.ts' }],
        note: 'includes the preparation of the held call up to the hold point',
        expect: {
          css: { 'a.ts': ['color:red;'] },
          prepared: ['a.ts', 'b.ts', 'leaf.ts'],
          evaluated: ['a.ts', 'leaf.ts'],
        },
      },
      { do: 'release', id: 'b' },
      {
        do: 'join',
        expect: {
          css: { b: ['background:red;'] },
          prepared: [],
          evaluated: ['b.ts', 'barrel.ts', 'leaf.ts'],
        },
      },
    ],
  },
  {
    id: 'new-and-first-root-together-after-edit',
    title:
      'edit of a leaf, a new root behind `export *` and the first root in ' +
      'parallel',
    refs: [],
    files: leafProject,
    steps: [
      coldBuild('leaf.ts'),
      { do: 'write', files: editBehindStar },
      {
        do: 'transform',
        calls: [{ file: 'b.ts' }, { file: 'a.ts' }],
        expect: {
          css: { 'b.ts': ['background:red;'], 'a.ts': ['color:red;'] },
          prepared: ['a.ts', 'b.ts', 'leaf.ts'],
          evaluated: ['a.ts', 'b.ts', 'barrel.ts', 'leaf.ts'],
        },
      },
    ],
  },
  {
    id: 'new-root-edited-barrel-after-edit',
    title:
      'edit of a barrel that now defines the value itself, a new root ' +
      'imports it first',
    refs: [],
    files: barrelProject,
    steps: [
      coldBarrelBuild,
      { do: 'write', files: editOfBarrel },
      {
        do: 'transform',
        calls: [{ file: 'b.ts' }],
        expect: {
          css: { 'b.ts': ['background:blue;'] },
          prepared: ['b.ts'],
          evaluated: ['b.ts'],
        },
        knownBug: {
          impact: 'correctness',
          description:
            'The new root follows the re-exports the barrel had before the ' +
            'edit.',
          intended: {
            css: { 'b.ts': ['background:red;'] },
            prepared: ['b.ts', 'barrel.ts'],
            evaluated: ['b.ts', 'barrel.ts'],
          },
        },
      },
      {
        do: 'transform',
        calls: [{ file: 'a.ts' }],
        expect: {
          css: { 'a.ts': ['color:red;'] },
          prepared: ['a.ts', 'barrel.ts'],
          evaluated: ['a.ts', 'barrel.ts'],
          reset: 'recovery',
        },
        knownBug: {
          impact: 'performance',
          description:
            'The edit is noticed only here, and the whole cache is reset ' +
            'because of it.',
          intended: { ...firstRootRebuilt, reset: 'none' },
        },
      },
    ],
  },
  {
    id: 'new-root-edited-barrel-after-invalidation',
    title:
      'edit and invalidateForFile of a barrel that now defines the value ' +
      'itself, a new root imports it first',
    refs: [],
    files: barrelProject,
    steps: [
      coldBarrelBuild,
      { do: 'write', files: editOfBarrel },
      { do: 'invalidate', files: ['barrel.ts'] },
      transformRoot('b.ts', {
        css: { 'b.ts': ['background:red;'] },
        prepared: ['b.ts', 'barrel.ts'],
        evaluated: ['b.ts', 'barrel.ts'],
      }),
      transformRoot('a.ts', firstRootRebuilt),
    ],
  },
  {
    id: 'new-root-own-export-of-mixed-module-after-edit',
    title:
      'edit of a leaf behind a module with a named re-export and an export ' +
      'of its own, a new root imports only the own export first',
    refs: [],
    files: mixedModuleProject,
    steps: [
      transformRoot('a.ts', {
        css: { 'a.ts': ['color:blue;'] },
        prepared: ['a.ts', 'leaf.ts'],
        evaluated: ['a.ts', 'leaf.ts', 'mixed.ts'],
      }),
      transformRoot('b.ts', {
        css: { 'b.ts': ['color:green;'] },
        prepared: ['b.ts', 'mixed.ts'],
        evaluated: ['b.ts', 'mixed.ts'],
      }),
      {
        do: 'write',
        files: {
          'leaf.ts': runtimeValue('tone', 'red'),
          'c.ts': newRoot('size', './mixed'),
        },
      },
      transformRoot('c.ts', {
        css: { 'c.ts': ['background:green;'] },
        prepared: ['c.ts', 'mixed.ts'],
        evaluated: ['c.ts', 'mixed.ts'],
      }),
      {
        do: 'transform',
        calls: [{ file: 'a.ts' }],
        expect: {
          css: { 'a.ts': ['color:blue;'] },
          prepared: [],
          evaluated: [],
        },
        knownBug: {
          impact: 'correctness',
          description:
            'mixed.ts was stored again for `size` alone and no longer names ' +
            'leaf.ts as a dependency, so the edit does not reach a.ts.',
          intended: {
            css: { 'a.ts': ['color:red;'] },
            prepared: ['a.ts', 'leaf.ts'],
            evaluated: ['a.ts', 'leaf.ts', 'mixed.ts'],
          },
        },
      },
      {
        do: 'transform',
        calls: [{ file: 'a.ts' }],
        expect: {
          css: { 'a.ts': ['color:blue;'] },
          prepared: [],
          evaluated: [],
        },
        knownBug: {
          impact: 'correctness',
          description: 'A repeated transform does not notice the edit either.',
          intended: { css: { 'a.ts': ['color:red;'] } },
        },
      },
    ],
  },
];

/** An edit that a root transformed for the first time reaches first. */
export const newRootScenarios: FreshnessScenario[] =
  scenarios.flatMap(withEachStrategy);
