/* eslint-env jest */
import type { EvalStrategy } from '@wyw-in-js/shared';
import dedent from 'dedent';

import { collectOxcExpressionDependencies } from '../collectOxcTemplateDependencies';
import * as recursiveProof from '../collectOxcTemplateDependencies/recursiveProof';

const filename = '/source.ts';
const calls = 6;

const lines = (create: (index: number) => string): string =>
  Array.from({ length: calls }, (_, index) => create(index)).join('\n');

/** Extracts the interpolations of the `css` templates. */
const extract = (code: string, strategy: EvalStrategy = 'hybrid') => {
  const styles = [...code.matchAll(/css`[^`]*`/g)].map(
    ({ 0: text, index }) => ({
      end: index + text.length,
      start: index,
    })
  );
  const interpolations = styles.flatMap((style) =>
    [...code.slice(style.start, style.end).matchAll(/(?<=\$\{)[^}]*/g)].map(
      ({ 0: text, index }) => ({
        end: style.start + index + text.length,
        start: style.start + index,
      })
    )
  );
  const result = collectOxcExpressionDependencies(code, filename, {
    evaluate: true,
    targetExpressionSpans: interpolations,
    processorManagedExpressionSpans: styles,
    strategy,
  });

  return {
    ...result,
    values: Object.fromEntries(
      interpolations.map(({ end, start }, index) => {
        const { ex } = result.expressionValues[index];
        return [
          code.slice(start, end),
          ex.type === 'Identifier'
            ? result.staticValues.find(({ name }) => name === ex.name)?.value
            : undefined,
        ];
      })
    ),
  };
};

/** The static value of every interpolation by its source. */
const evaluate = (
  code: string,
  strategy?: EvalStrategy
): Record<string, unknown> => extract(code, strategy).values;

describe('proofs of local calls', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Each further call used to take three or more times the proofs of the calls
  // before it. Counting them shows that without a clock.
  it.each([
    [
      'a constant as the argument',
      lines((index) => `const size${index} = rem(gutter);`),
      '1rem',
    ],
    [
      'a field of an object as the argument',
      lines((index) => `const size${index} = rem(theme.gutter);`),
      '1rem',
    ],
    [
      'the result of the previous call as the argument',
      lines(
        (index) =>
          `const size${index} = next(${index ? `size${index - 1}` : 'gutter'});`
      ),
      16 + calls,
    ],
    [
      'nested calls',
      lines((index) => `const size${index} = rem(next(gutter));`),
      '1.0625rem',
    ],
    [
      'a helper that reads the constant itself',
      lines((index) => `const size${index} = scale(gutter);`),
      256,
    ],
    [
      'a helper that calls another helper',
      lines((index) => `const size${index} = remOfNext(gutter);`),
      '1.0625rem',
    ],
    [
      'statements',
      `${lines(() => 'rem(gutter);')}\nconst size${calls - 1} = rem(gutter);`,
      '1rem',
    ],
  ])('proves each call once: %s', (_form, code, expected) => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const gutter = 16;
        const theme = { gutter };
        const rem = (value) => \`\${value / 16}rem\`;
        const next = (value) => value + 1;
        const scale = (value) => value * gutter;
        const remOfNext = (value) => rem(next(value));
        ${code}
        const box = css\`padding: \${size${calls - 1}};\`;
      `)
    ).toEqual({ [`size${calls - 1}`]: expected });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 3);
  });

  it('proves each call in the properties of an object once', () => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const gutter = 16;
        const rem = (value) => \`\${value / 16}rem\`;
        const sizes = {
          ${lines((index) => `size${index}: rem(gutter),`)}
        };
        const box = css\`padding: \${sizes.size3};\`;
      `)
    ).toEqual({ 'sizes.size3': '1rem' });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 3);
  });

  // In its body such a helper has a value for its own name.
  it.each([
    [
      'a function declaration',
      'function rem(value) { return `${(value / base).toFixed(2)}rem`; }',
    ],
    [
      'a named function expression',
      'const rem = function rem(value) { return `${(value / base).toFixed(2)}rem`; };',
    ],
    [
      'a function declaration that reads an object which a call changes',
      dedent`
        const theme = { base: 1 };
        function setBase(value) { theme.base = value; }
        setBase(16);
        function rem(value) { return \`\${value / theme.base + base}rem\`; }
      `,
    ],
  ])('refuses each call once: %s', (_form, helpers) => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const base = 16;
        const gutter = 8;
        ${helpers}
        ${lines(
          (index) => `const size${index} = rem(${index});
            const box${index} = css\`
              width: \${rem(${index} + 8)};
              margin: \${size${index}} \${gutter};
            \`;`
        )}
      `)
    ).toMatchObject({ gutter: 8, 'rem(0 + 8)': undefined, size0: undefined });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 20);
  });

  it('refuses a variable that one of the calls changes', () => {
    expect(
      evaluate(dedent`
        let total = 0;
        const gutter = 16;
        const rem = (value) => \`\${value / 16}rem\`;
        const add = (value) => {
          total += value;
          return total;
        };
        const before = rem(gutter);
        const first = add(gutter);
        const second = add(gutter);
        const after = rem(gutter);
        const box = css\`
          margin: \${total};
          padding: \${first};
          inset: \${second};
        \`;
      `)
    ).toEqual({ first: undefined, second: undefined, total: undefined });
  });

  it('refuses an object that one of the calls changes', () => {
    expect(
      evaluate(dedent`
        const theme = { gutter: 16 };
        const read = (source) => source.gutter;
        const widen = (target, value) => {
          target.gutter = value;
          return value;
        };
        const before = read(theme);
        const wide = widen(theme, 32);
        const after = read(theme);
        const box = css\`
          margin: \${theme.gutter};
          padding: \${after};
        \`;
      `)
    ).toEqual({ after: undefined, 'theme.gutter': undefined });
  });

  it('refuses a variable that a helper changes through another helper', () => {
    expect(
      evaluate(dedent`
        let current = 16;
        const set = (value) => {
          current = value;
          return value;
        };
        const reset = (value) => set(value) + 1;
        const first = reset(8);
        const second = reset(first);
        const box = css\`
          margin: \${current};
          padding: \${second};
        \`;
      `)
    ).toEqual({ current: undefined, second: undefined });
  });

  it('refuses the calls that depend on themselves through a function', () => {
    expect(
      evaluate(dedent`
        const gutter = 16;
        const loop = (value) => (value > 0 ? loop(value - 1) : unknown());
        const first = loop(gutter);
        const second = loop(first);
        const box = css\`padding: \${second};\`;
      `)
    ).toEqual({ second: undefined });
  });

  it('keeps a value static when an earlier style has asked for the proofs', () => {
    expect(
      evaluate(dedent`
        const base = 4;
        const size = base;
        const one = (value) => (value ? 1 : 2);
        one(size);
        function Card() {
          const inner = one(base);
          return css\`padding: \${base}; margin: \${size};\`;
        }
        const box = css\`margin: \${String(base)};\`;
      `)
    ).toEqual({ base: 4, size: 4, 'String(base)': '4' });
  });

  it('refuses a value that depends on a refused call', () => {
    expect(
      evaluate(dedent`
        const base = 4;
        const theme = { gap: base };
        const read = (value) => theme.gap;
        const step = 8;
        export function Card() {
          read(theme.gap);
          return css\`height: \${read(step)};\`;
        }
        export const size = base > 2 ? step : read(read(theme.gap));
        theme.gap++;
      `)
    ).toEqual({ 'read(step)': undefined });
  });

  it('does not keep a value of a call that runs after a write', () => {
    expect(
      evaluate(dedent`
        const add = (left, right) => left + right;
        const theme = { gap: 1 };
        const withGap = (value) => theme.gap + value;
        const inner = withGap(1);
        const step = 10;
        const outer = step + 1;
        export function Card() {
          const box = css\`width: \${outer};\`;
          return css\`margin: \${outer + inner};\`;
        }
        theme.gap = 5;
        add(inner, step);
      `)
    ).toEqual({ outer: 11, 'outer + inner': 13 });
  });

  it('refuses a var declared after the calls when one of them changes it', () => {
    expect(
      evaluate(dedent`
        const rem = (value) => \`\${value / 16}rem\`;
        const grow = (value) => {
          gutter += value;
          return gutter;
        };
        function Card() {
          rem(gutter);
          grow(gutter);
        }
        var gutter = 16;
        Card();
        const box = css\`padding: \${gutter};\`;
      `)
    ).toEqual({ gutter: undefined });
  });

  it('proves a call again when a var was not assigned for the first asker', () => {
    expect(
      evaluate(dedent`
        const gap = 8;
        const theme = { gap, wide: 7 };
        const one = (value) => (value ? 1 : 2);
        const box = css\`padding: \${one(gap ? late : 1)};\`;
        var late = 1;
        function Card() {
          const margin = gap;
          return css\`margin: \${margin};\`;
        }
        const last = one(theme.wide);
      `)
    ).toEqual({ margin: 8, 'one(gap ? late : 1)': 1 });
  });

  it('does not keep what was found while a refused call was taken for pure', () => {
    expect(
      evaluate(dedent`
        const base = 6;
        const step = base;
        const five = () => 5 * 1;
        five(gap * base);
        five(wide * size);
        var gap = 3;
        const rest = () => size - step;
        const wide = gap;
        var size = step ? gap : 1;
        const box = css\`margin: \${rest()}; padding: \${wide};\`;
      `)
    ).toEqual({ 'rest()': undefined, wide: undefined });
  });

  it('keeps a value under static when a var read by its calls is assigned', () => {
    expect(
      evaluate(
        dedent`
          var gap = 3;
          const theme = { gap: gap };
          let read = () => theme;
          function Card() {
            return css\`margin: \${read};\`;
          }
          const last = (value = 1) => value;
          const sizes = [last(theme.gap), last(gap)];
          function Wide() {
            return css\`padding: \${theme};\`;
          }
          var second = gap;
          const shown = String(second);
        `,
        'static'
      )
    ).toEqual({ read: undefined, theme: { gap: 3 } });
  });

  it('does not take a parameter for the constant of the same name', () => {
    expect(
      evaluate(dedent`
        const base = 2;
        var size = base;
        let print = (base) => String(size);
        const box = css\`padding: \${print(size)};\`;
        const wide = css\`margin: \${print(1)};\`;
      `)
    ).toEqual({ 'print(1)': '2', 'print(size)': '2' });
  });

  it('does not keep an answer that was found before a var was assigned', () => {
    expect(
      evaluate(dedent`
        const base = 1;
        var size = base ? base : 3;
        const one = (value) => (size ? 1 : 2);
        const theme = { gap: size, wide: 7 };
        const box = css\`padding: \${one(1)}; margin: \${theme.wide};\`;
      `)
    ).toEqual({ 'one(1)': 1, 'theme.wide': 7 });
  });

  it('does not keep a refusal that the values of the asker change', () => {
    expect(
      evaluate(dedent`
        const gutter = 8;
        const print = (value) => String(gutter);
        const size = gutter;
        function Card() {
          print(size);
          print(size);
          return css\`width: \${gutter + size};\`;
        }
        const box = css\`width: \${print(size)};\`;
        const wide = css\`width: \${String(size)};\`;
      `)
    ).toEqual({
      'String(size)': '8',
      'gutter + size': 16,
      'print(size)': '8',
    });
  });

  it('does not keep a refusal that depends on the asker', () => {
    expect(
      evaluate(dedent`
        export const base = 5;
        var size = base ? base : 1;
        var gap = base;
        const show = (value) => String(size);
        const theme = { gap: size ? show(0) : 1, wide: 5 };
        const box = css\`padding: \${show(theme.gap)}; margin: \${gap};\`;
      `)
    ).toEqual({ gap: 5, 'show(theme.gap)': '5' });
  });

  it('proves a refused call again with the values of an evaluation', () => {
    expect(
      evaluate(dedent`
        const base = 1;
        const size = base;
        const show = (value, unit) => (size ? 1 : 2);
        const wrap = (value) => show(1, 1);
        const first = show(unit, 1);
        const box = css\`padding: \${wrap(1)};\`;
      `)
    ).toEqual({ 'wrap(1)': 1 });
  });

  it.each([
    ['the same call', lines((index) => `const size${index} = scale(late);`)],
    [
      'the result of the previous call as the argument',
      lines(
        (index) =>
          `const size${index} = scale(${index ? `size${index - 1}` : 'late'});`
      ),
    ],
    ['nested calls', `${'scale('.repeat(calls)}late${')'.repeat(calls)};`],
    [
      'calls that cannot be proved',
      lines((index) => `const size${index} = scale(late * props.size);`),
    ],
  ])('proves the calls above a var together: %s', (_form, code) => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const base = 8;
        const unit = base;
        const step = unit;
        const scale = (value) => value * step + late;
        export function Card(props) {
          ${code}
          return css\`padding: \${scale(step)};\`;
        }
        var late = 2;
        const box = css\`margin: \${scale(1)};\`;
      `)
    ).toEqual({ 'scale(1)': 10, 'scale(step)': undefined });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 10);
  });

  it('proves the calls of the components above a var together', () => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const step = 8;
        const scale = (value) => value * step + late;
        ${lines(
          (index) => `export function Card${index}() {
            const size = scale(late);
            return css\`padding: \${scale(step)};\`;
          }`
        )}
        var late = 2;
        const box = css\`margin: \${scale(1)};\`;
      `)
    ).toEqual({ 'scale(1)': 10, 'scale(step)': 66 });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 10);
  });

  it('proves the calls between constants above a var together', () => {
    const run = jest.spyOn(recursiveProof, 'run');

    expect(
      evaluate(dedent`
        const base = 4;
        const scale = (value) => value * base + late;
        const size0 = 1;
        ${lines(
          (index) =>
            `scale(size${index});\nconst size${index + 1} = scale(base);`
        )}
        var late = 3;
        const box = css\`padding: \${base};\`;
      `)
    ).toEqual({ base: 4 });
    expect(run.mock.calls.length).toBeLessThanOrEqual(calls * 20);
  });

  // Each value was lost by a way to keep the answers that was tried.
  it.each([
    [
      'a call that was refused because of a call under proof',
      dedent`
        const theme = { gap: 1 };
        const step = theme.gap;
        var base = 5;
        function gap() {
          return theme.gap;
        }
        const box = css\`
          margin: \${gap(late)};
          padding: \${gap(step)};
          inset: \${gap(base + late, theme.gap)};
        \`;
        var late = 6;
      `,
      { 'gap(base + late, theme.gap)': 1, 'gap(late)': 1, 'gap(step)': 1 },
    ],
    [
      'a call with a name that had no value for the call before it',
      dedent`
        const theme = { gap: 1 };
        const step = theme.gap;
        function gap() {
          return theme.gap;
        }
        const box = css\`
          margin: \${gap(late)};
          padding: \${gap(step)};
          inset: \${gap(late, theme.gap)};
        \`;
        var late = 6;
      `,
      { 'gap(late)': 1, 'gap(late, theme.gap)': 1, 'gap(step)': 1 },
    ],
    [
      'a call that was refused because of a call that another proof needed',
      dedent`
        const base = 6;
        const step = base;
        const five = () => 5 * 1;
        five(gap * base);
        var gap = 3;
        const rest = () => size - step;
        const first = five(step);
        const wide = gap;
        var size = step ? gap : 1;
        const box = css\`margin: \${rest()}; padding: \${wide};\`;
      `,
      { 'rest()': undefined, wide: 3 },
    ],
    [
      'a call with a name that had no value for a call that it needs',
      dedent`
        const gap = 4;
        const step = gap;
        const read = (value = 1) => step;
        try {
          read(value);
        } catch (error) {}
        function again() {
          return read(5);
        }
        const box = css\`margin: \${read(1, step)}; padding: \${again()};\`;
      `,
      { 'again()': 4, 'read(1, step)': undefined },
    ],
    [
      'a constant that no proof has read before',
      dedent`
        const base = 5;
        const step = base;
        const inner = () => step - late;
        const outer = () => inner();
        inner();
        var late = 8;
        const box = css\`padding: \${String(step)};\`;
      `,
      { 'String(step)': '5' },
    ],
    [
      'a var that a call reads through another function',
      dedent`
        const base = 9;
        const theme = { gap: base };
        const gap = theme.gap;
        const inner = () => gap - base;
        const outer = () => inner(late);
        const size = outer(gap);
        function Card() {
          return css\`margin: \${inner}; padding: \${late};\`;
        }
        theme.gap++;
        var late = 1;
      `,
      { inner: undefined, late: 1 },
    ],
    [
      'a var that the calls read from different places',
      dedent`
        const size = 5;
        var gap = size;
        const step = gap;
        const base = gap;
        const read = () => {
          const unused = step;
          return size;
        };
        const total = base;
        var wide = 1;
        const first = read(step && wide);
        function Card() {
          const own = gap;
          return css\`margin: \${Math.max(total)};\`;
        }
        const last = read(size);
        const box = css\`margin: \${total - base};\`;
      `,
      { 'Math.max(total)': undefined, 'total - base': 0 },
    ],
  ])('still finds a value: %s', (_form, code, expected) => {
    expect(evaluate(code)).toEqual(expected);
  });

  // `static` reads a var once more by its place in the source when it has no
  // value where the style runs. The answers of one reading do not fit the other.
  it.each([
    [
      'by a call that is refused',
      dedent`
        const base = 8;
        const theme = { gap: late };
        const step = base;
        const size = base;
        function read() {
          return theme.gap;
        }
        var late = size;
        var gap = read();
        function getSize() {
          return size;
        }
        function getStep() {
          return step;
        }
        function Card() {
          return css\`margin: \${getSize()}; padding: \${getStep()};\`;
        }
      `,
      { 'getSize()': 8, 'getStep()': 8 },
    ],
    [
      'by a call that is pure',
      dedent`
        var gap = 4;
        const theme = { gap: gap };
        const copy = theme;
        const pick = (value = 1) => 1;
        function read() {
          return theme.gap;
        }
        function Card() {
          return css\`margin: \${copy ? 1 : read()}; padding: \${copy.gap};\`;
        }
        var late = 1;
        const box = pick(1, gap + late);
      `,
      { 'copy ? 1 : read()': 1, 'copy.gap': 4 },
    ],
  ])('still finds a value when a var is read %s', (_form, code, expected) => {
    expect(evaluate(code, 'static')).toEqual(expected);
  });

  // With `static` a value that is not found stops the build.
  it.each(['hybrid', 'static'] as const)(
    'proves a call again with the parameters of the function around it: %s',
    (strategy) => {
      const code = dedent`
        export function Box() {
          return css\`padding: \${inset(1, 2)};\`;
        }
        function px(value) {
          return \`\${value * unit}px\`;
        }
        function inset(top, side) {
          return \`\${px(top)} \${px(side)}\`;
        }
        var unit = 8;
      `;

      expect(evaluate(code, strategy)).toEqual({ 'inset(1, 2)': '8px 16px' });
    }
  );

  it('proves a call again with a function that a parameter holds', () => {
    expect(
      evaluate(dedent`
        export function Box() {
          return css\`padding: \${inset(twice)};\`;
        }
        function px(value) {
          return \`\${value * unit}px\`;
        }
        function twice(value) {
          return value * 2;
        }
        function inset(change) {
          return \`\${px(change(2))} \${px(3)}\`;
        }
        var unit = 8;
      `)
    ).toEqual({ 'inset(twice)': '32px 24px' });
  });

  it('reports a NODE_ENV fallback that a proof has read for the value', () => {
    const { NODE_ENV } = process.env;
    process.env.NODE_ENV = 'production';
    try {
      const { nodeEnvFallbacks, values } = extract(dedent`
        const mode = typeof process.env.NODE_ENV;
        const pick = (value) => (mode ? value : 3);
        const first = pick(typeof mode);
        pick(first);
        const second = pick(4);
        const box = css\`content: \${first};\`;
      `);

      expect(values).toEqual({ first: 'string' });
      expect(nodeEnvFallbacks).toContainEqual(
        expect.objectContaining({ source: 'typeof process.env.NODE_ENV' })
      );
    } finally {
      if (NODE_ENV === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = NODE_ENV;
      }
    }
  });
});
