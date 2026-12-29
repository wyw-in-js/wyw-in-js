import { join } from 'path';

import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { type RawSourceMap, SourceMapGenerator } from 'source-map';

import { transform } from '../transform';
import { EventEmitter } from '../utils/EventEmitter';

const filename = join(__dirname, 'example.ts');

const compile = (
  code: string,
  {
    eventEmitter,
    file = filename,
    inputSourceMap,
    strategy,
  }: {
    eventEmitter?: EventEmitter;
    file?: string;
    inputSourceMap?: RawSourceMap;
    strategy?: 'execute' | 'hybrid' | 'static';
  } = {}
) =>
  transform(
    {
      eventEmitter,
      options: {
        filename: file,
        inputSourceMap,
        root: __dirname,
        pluginOptions: {
          configFile: false,
          ...(strategy && { eval: { strategy } }),
          tagResolver: (source, tag) => {
            if (source === 'styles' && tag === 'css') {
              return join(__dirname, '__fixtures__', 'test-css-processor.js');
            }
            return source === 'author' ||
              (source === './__fixtures__/foo.js' && tag === 'foo3')
              ? join(__dirname, '__fixtures__', 'test-source-only-processor.js')
              : null;
          },
        },
      },
    },
    code,
    async (source) =>
      source === './__fixtures__/foo.js' ? join(__dirname, source) : null
  );

const position = (code: string, token: string) => {
  const offset = code.indexOf(token);
  if (offset === -1) throw new Error(`Missing ${token} in ${code}`);
  const lines = code.slice(0, offset).split(/\r\n|[\r\n\u2028\u2029]/);
  return { column: lines.at(-1)!.length, line: lines.length };
};

describe('source-only processors', () => {
  it('receives the original TypeScript call without evaluating its closure', async () => {
    const call = `record<string>({
  setup({ read }: Context) {
    return () => read() + suffix;
  },
})`;
    const result = await compile(`import { capture as record } from 'author';
throw new Error('must not execute the author module');
export function make(suffix: string) {
  return /* 🎨 */ ${call};
}`);

    expect(result.code).toContain(`return /* 🎨 */ ${JSON.stringify(call)};`);
    expect(result.dependencies).toEqual([]);
  });

  it('can emit a typed expression with lexical references', async () => {
    const text = '((): number => local + 1)() // generated';
    const result = await compile(`import { emit } from 'author';
export const run = (local: number) => 2 * emit(${JSON.stringify(text)});`);

    expect(result.code).toContain(`2 * (${text}\n)`);
    expect(result.code).not.toContain('author');
  });

  it.each(['execute', 'hybrid', 'static'] as const)(
    'does not evaluate a source-only module with strategy %s',
    async (strategy) => {
      let evaluations = 0;
      const eventEmitter = new EventEmitter(
        (labels, type) => {
          if (type === 'start' && labels.method === 'transform:evalFile') {
            evaluations += 1;
          }
        },
        () => 0,
        () => {}
      );
      const call = 'capture(fail(), ...args)';
      const source = `import { capture } from 'author';
function fail() { throw new Error('eager argument'); }
export const run = (...args: string[]) => ${call};`;
      const result = await compile(source, { eventEmitter, strategy });
      expect(result.code).toContain(JSON.stringify(call));
      expect(evaluations).toBe(0);
    }
  );

  it('shares one file context per pass and reports the exact range on edits', async () => {
    const check = async (call: string) => {
      const source = `import { report } from 'author';\r\nexport const a = /* 🎨 */ ${call}, b = report(2);`;
      const result = await compile(source);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          category: 'author/first',
          end: position(source, ', b'),
          filename,
          message: call,
          start: position(source, call),
        }),
      ]);
    };
    await check('report(1)');
    await check('report(\r\n  42\r\n)');
  });

  it('preserves significant blank lines inside generated templates', async () => {
    const literal = '`a  \n\nb`';
    const result = await compile(`import { emit } from 'author';
export const text = emit(${JSON.stringify(literal)});`);
    expect(result.code).toContain(literal);
  });

  it('handles a direct tagged template without extracting its substitutions', async () => {
    const tag = 'capture`before ${read(x)} after`';
    const result = await compile(`import { capture } from 'author';
export const run = (x: number) => ${tag};`);
    expect(result.code).toContain(JSON.stringify(tag));
  });

  it('handles calls in TSX without treating elements as processor calls', async () => {
    const call = 'capture(<Grid data={rows} />)';
    const result = await compile(
      `import { capture, Grid } from 'author';
export const run = (rows: Row[]) => [${call}, <Grid />];`,
      { file: join(__dirname, 'example.tsx') }
    );
    expect(result.code).toContain(`[${JSON.stringify(call)}, <Grid />]`);
  });

  it.each(['', 'x); run(); (y', 'x) + (y', 'const x = 1', 'x +'])(
    'reports invalid replacement %j at the original call',
    async (text) => {
      const code = `import { emit } from 'author';
export const x = emit(${JSON.stringify(text)});`;
      await expect(compile(code)).rejects.toThrow(
        /example\.ts: .*single replacement expression[\s\S]*> 2 \| export const x = emit\(/
      );
    }
  );

  it('only replaces the imported call, preserving sequences and use of its result', async () => {
    const result = await compile(`import { capture } from 'author';
export const name = (log(), capture(1)).toUpperCase();
export const other = capture(2).trim();
export const untouched = (capture: (v: number) => string) => capture(3);`);

    expect(result.code).toContain('(log(), "capture(1)").toUpperCase()');
    expect(result.code).toContain('"capture(2)".trim()');
    expect(result.code).toContain('=> capture(3)');
    expect(result.code).not.toContain('author');
  });

  it('keeps a genuine use of the original binding alongside a shadowed alias', async () => {
    const result = await compile(`import { capture as make } from 'author';
export const run = make(1);
export const local = (make: () => string) => make();
export const factory = make;`);
    expect(result.code).toContain(`import { capture as make } from 'author';`);
    expect(result.code).toContain('factory = make;');
  });

  it.each(['hybrid', 'execute', 'static'] as const)(
    'rejects a source-only call inside an evaluated interpolation before extraction (%s)',
    async (strategy) => {
      const source = `import { capture } from 'author';
import { css } from 'styles';
export const style = css\`color: \${capture(boom()) || 'green'};\`;`;
      await expect(compile(source, { strategy })).rejects.toThrow(
        /example\.ts: .*source-only.*evaluated[\s\S]*> 3 \| export const style[\s\S]*\^{15}/
      );
    }
  );

  it('checks a replacement in the enclosing function context', async () => {
    const code = `import { emit } from 'author';
export function read() { return emit("await run()"); }`;
    await expect(compile(code)).rejects.toThrow(
      /example\.ts: .*replacement expression[\s\S]*> 2 \| export function read/
    );
    const valid = await compile(`import { emit } from 'author';
export async function read() { return emit("await run()"); }
export function* values() { return emit("yield 1"); }`);
    expect(valid.code).toContain('(await run()');
    expect(valid.code).toContain('(yield 1');
  });

  describe.each(['execute', 'hybrid', 'static'] as const)(
    'local dependencies with %s',
    (strategy) => {
      it.each([
        ['const v = capture(boom());', "v || 'green'"],
        ['const x = capture(boom()); const v = x;', "v || 'green'"],
        ['const { x = capture(boom()) } = {}; const v = x;', "v + ''"],
        ['let v = ""; v = capture(boom());', "v + ''"],
      ])(
        'does not copy source-only syntax into evaluation via %s',
        async (declarations, expression) => {
          const source = `import { foo3 as capture } from './__fixtures__/foo.js';
import { css } from 'styles';
function boom() { throw new Error('executed a source-only argument'); }
export function get() {
  ${declarations}
  return css\`color: \${${expression}};\`;
}`;
          await expect(compile(source, { strategy })).rejects.toThrow(
            /example\.ts: .*source-only.*evaluated[\s\S]*> 5 \| [\s\S]*\^{15}/
          );
        }
      );
    }
  );

  it('respects async bodies nested in class fields and parameters', async () => {
    const result = await compile(`import { emit } from 'author';
export class Example { read = async () => emit("await run()"); }
export function read(x = async () => emit("await run()")) { return x; }`);
    expect(result.code.match(/\(await run\(\)/g)).toHaveLength(2);
  });

  it.each([
    'class Example { field = emit("await run()"); }',
    'class Example { static { emit("await run()"); } }',
    'async function read(x = emit("await run()")) {}',
    'function* values(x = emit("yield 1")) {}',
    'const read = async (x = emit("await run()")) => x;',
  ])('checks the replacement context in %s', async (declaration) => {
    await expect(
      compile(`import { emit } from 'author';\nexport ${declaration}`)
    ).rejects.toThrow(
      /example\.ts: .*replacement expression[\s\S]*> 2 \| export /
    );
  });

  it.each(['\r', '\r\n', '\u2028', '\u2029'])(
    'keeps diagnostics and mappings on ECMAScript lines separated by %j',
    async (newline) => {
      const source = [
        "import { report } from 'author';",
        'export const x = report(1);',
        'export const tail = 2;',
      ].join(newline);
      const { code, diagnostics, sourceMap } = await compile(source);
      expect(diagnostics?.[0]?.start).toMatchObject(
        position(source, 'report(')
      );
      const map = new TraceMap(JSON.stringify(sourceMap));
      expect(originalPositionFor(map, position(code, 'tail'))).toMatchObject(
        position(source, 'tail')
      );
    }
  );

  it('keeps a generated expression separate from the preceding statement', async () => {
    const result = await compile(`import { emit } from 'author';
notify()
emit("run()")
if (ready) emit("finish()")`);

    expect(result.code).toMatch(/notify\(\)(?:;|\s+0,)/);
    expect(result.code).toMatch(/if \(ready\) (?:0, )?\(finish\(\)/);
  });

  it('reserves import names once per file and reuses identical requests', async () => {
    const source = `import { wrap, bind } from 'author';
const helper = 1;
export const run = (helper2: number) => [wrap(helper), bind(helper2), wrap(() => helper2)];`;
    const { code } = await compile(source);
    expect(
      code.match(/import \{ wrap as helper3 \} from "runtime";/g)
    ).toHaveLength(1);
    expect(code).toContain('import helper4 from "runtime/bind";');
    expect(code).toContain('helper3((helper\n))');
    expect(code).toContain('helper4((helper2\n))');
    expect(code).toContain('helper3((() => helper2\n))');
    expect((await compile(source)).code).toBe(code);
  });

  it('maps generated expressions to their call and retains surrounding columns after edits', async () => {
    const source = `import { wrap, emit } from 'author';
import { payload } from './keep';

export const run = () => /* 🎨 */ wrap(
  payload
) + tail;
export const value = emit("(() => {\\nreturn 42;\\n})()") + other;
export const last = 1;`;
    const { code, sourceMap } = await compile(source);
    const map = new TraceMap(JSON.stringify(sourceMap));
    const original = (token: string) =>
      originalPositionFor(map, position(code, token));
    expect(map.sourcesContent).toEqual([source]);
    expect(original('helper((')).toMatchObject(position(source, 'wrap('));
    expect(original('return 42')).toMatchObject(position(source, 'emit('));
    ['tail', 'other', 'last'].forEach((token) => {
      expect(original(token)).toMatchObject(position(source, token));
    });
    expect(original('import { wrap as')).toMatchObject({ source: null });
  });

  it('reserves the names of intermediate CSS helpers before adding imports', async () => {
    const result = await compile(`import { css } from 'styles';
import { run } from 'author';
const theme = { size: 21 };
export const text = run('hello');
export const after = css\`margin: \${theme.size}px;\`;`);

    expect(result.code).toContain('import { run as _exp2 } from "runtime";');
    expect(result.code).toContain('text = _exp2()');
    expect(result.code).not.toContain('const _exp =');
    expect(result.cssText).toContain('margin:21px');
  });

  it('composes the original call position with an input source map', async () => {
    const source = `import { wrap } from 'author';
export const run = () => wrap(local);`;
    const input = new SourceMapGenerator({ file: filename });
    const original = { line: 12, column: 7 };
    input.addMapping({
      generated: position(source, 'wrap('),
      original,
      source: 'original.ts',
    });
    input.setSourceContent('original.ts', '// original');
    const { code, sourceMap } = await compile(source, {
      inputSourceMap: input.toJSON(),
    });
    const map = new TraceMap(JSON.stringify(sourceMap));
    expect(map.sourcesContent).toEqual(['// original']);
    expect(originalPositionFor(map, position(code, 'helper(('))).toMatchObject({
      ...original,
      source: 'original.ts',
    });
  });

  it('keeps ordinary interpolation values on both sides of a source-only call', async () => {
    const result = await compile(`import { css } from 'styles';
import { capture } from 'author';
const size = 12;
export const before = css\`padding: \${size}px;\`;
export const run = (x: number) => capture({ setup() { return () => x; } });
export const after = css\`margin: \${size + 5}px;\`;`);

    expect(result.cssText).toContain('padding:12px');
    expect(result.cssText).toContain('margin:17px');
    expect(result.code).toContain('"capture({ setup() { return () => x; } })"');
    expect(result.code).not.toContain('_exp');
  });

  it('lets the outer source-only processor own even nested processor syntax', async () => {
    const call = 'capture(() => css`color: ${color};`, emit("not valid"))';
    const result = await compile(`import { css } from 'styles';
import { capture, emit } from 'author';
export const run = (color: string) => ${call};`);

    expect(result.code).toContain(JSON.stringify(call));
    expect(result.cssText).toBeFalsy();
  });

  it('does not treat a nested call in source-only syntax as a mutation of a later style', async () => {
    const result = await compile(
      `import { css } from 'styles';
import { capture } from 'author';
const theme = { size: 12 };
export const receipt = capture(update(theme));
export const style = css\`margin: \${theme.size}px;\`;`,
      { strategy: 'static' }
    );
    expect(result.cssText).toContain('margin:12px');
    expect(result.code).toContain('"capture(update(theme))"');
  });
});
