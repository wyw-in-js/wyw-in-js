import { parseSync } from 'oxc-parser';

import { getAliasedChanges } from '../transform/generators/resolveStaticOxcValues/aliasedChanges';
import { addLaterChange } from '../transform/generators/resolveStaticOxcValues/laterChanges';
import { createStaticExportMemo } from '../transform/generators/resolveStaticOxcValues/types';
import { warnLaterChange } from '../transform/helpers/onceWarnings';

import { withProject } from './__utils__/project';

// The code that the resolver reads can differ from the file: a bundler or a
// processor may have changed it. A warning has to name a place in the file.
const CODE = 'export const o = { a: 5 };\nconst q = o;\nq.a = 7;';

const placeOf = async (file: string | null, code: string) => {
  const memo = createStaticExportMemo();
  await withProject(
    file === null ? {} : { 'values.ts': file },
    async (project) => {
      const filename = project.path('values.ts');
      const { node } = getAliasedChanges(parseSync(filename, code).program).get(
        'o'
      )!;
      addLaterChange(memo, `${filename}?used`, code, {
        changedLater: { name: 'o', node },
        imports: [],
      });
    }
  );
  return [...memo.laterChanges].map(({ place }) => place);
};

describe('the place of code that changes a value later', () => {
  it('is the place in the file', async () => {
    expect(await placeOf(CODE, CODE)).toEqual([{ column: 0, line: 3 }]);
  });

  it('is found in the file when the code was changed', async () => {
    const file = `type Theme = { a: number };\n\n${CODE.replace(
      'o =',
      'o: Theme ='
    )}`;
    expect(await placeOf(file, CODE)).toEqual([{ column: 0, line: 5 }]);
  });

  it('is not known when the file does not have the text once', async () => {
    const twice = `${CODE}\nconst p = {};\n{ const q = p; q.a = 7; }`;
    expect(await placeOf(twice, CODE)).toEqual([undefined]);
    expect(await placeOf(CODE, CODE.replace('7', '0x7'))).toEqual([undefined]);
  });

  it('is not a comment or a part of a longer text', async () => {
    const other = 'const eq = {};\n// q.a = 7;\neq.a = 70;\n';
    expect(
      await placeOf(`${other}${CODE.replace('q.a', '(q as any).a')}`, CODE)
    ).toEqual([undefined]);
    expect(await placeOf(`${other}${CODE}`, CODE)).toEqual([
      { column: 0, line: 6 },
    ]);
  });

  it('is not the only place in the file that the code has twice', async () => {
    const other = '{ const q = {}; q.a = 7; }\n';
    expect(
      await placeOf(
        `${other}${CODE.replace('q.a', '(q as any).a')}`,
        `${other}${CODE}`
      )
    ).toEqual([undefined]);
  });

  it('is not known when the file is not JavaScript', async () => {
    expect(await placeOf(`<script>${CODE}</script>`, CODE)).toEqual([
      undefined,
    ]);
  });

  it('is the place in the code of a virtual module', async () => {
    expect(await placeOf(null, CODE)).toEqual([{ column: 0, line: 3 }]);
  });
});

describe('the warning about code that changes a value later', () => {
  it.each([
    [{ column: 2, line: 3 }, 'values.ts:3:3: this code may change `o` after'],
    [undefined, 'values.ts: this file may change `o` after'],
  ])('says where the code is: %j', (place, expected) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    warnLaterChange({ filename: 'values.ts', name: 'o', place });
    expect(warn.mock.calls).toEqual([[expect.stringContaining(expected)]]);
    warn.mockRestore();
  });
});
