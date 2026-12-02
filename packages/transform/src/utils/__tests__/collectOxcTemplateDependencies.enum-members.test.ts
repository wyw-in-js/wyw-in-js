/* eslint-env jest */
import dedent from 'dedent';

import { collectOxcTemplateDependencies } from '../collectOxcTemplateDependencies';

const filename = '/snapshot.tsx';

const replayOf = (code: string): string => {
  const result = collectOxcTemplateDependencies(code, filename, true);
  return result.code.slice(0, result.code.indexOf('function C'));
};

describe('template snapshots of merged TypeScript enums', () => {
  it.each([
    ['a later', 'enum E { B = (theme.c = A, 1) } enum E { A = 2 }'],
    ['an earlier', 'enum E { A = 2 } enum E { B = (theme.c = A, 1) }'],
  ])(
    'replays the mutating declaration without the outer const shadowed by a member of %s declaration',
    (_position, declarations) => {
      const code = dedent`
        function C() {
          const A = 7;
          const theme = { c: 1 };
          ${declarations}
          const { c } = theme;
          return tag\`${'${c}'}\`;
        }
      `;

      const replay = replayOf(code);

      expect(replay).toContain('enum E { B');
      expect(replay).not.toContain('const A = 7');
    }
  );
});
