import { parseSync } from 'oxc-parser';

import { findExportTarget } from '../transform/generators/resolveStaticOxcValues/exportTargets';
import { collectStaticExpressionDependencies } from '../transform/generators/resolveStaticOxcValues/staticExpressionDependencies';

// Each case declares `o` and may change it from a place that does not name it
// in a top-level statement. The result is read as `V = o.x`; `value` is what
// plain JavaScript gives for it after the module runs.
const O = 'const o = { x: 1, n: { x: 1 }, list: [{ x: 1 }] };';

const changedCases: [name: string, source: string, read?: string][] = [
  ['an alias', `${O} const q = o; q.x = 7;`],
  ['an alias of an alias', `${O} const q = o; const r = q; r.x = 7;`],
  ['an alias assigned later', `${O} let q; q = o; q.x = 7;`],
  ['an alias of a member', `${O} const q = o.n; q.x = 7;`, 'o.n.x'],
  ['a destructured member', `${O} const { n } = o; n.x = 7;`, 'o.n.x'],
  [
    'a member behind a rest element',
    `${O} const { x, ...r } = o; r.n.x = 7;`,
    'o.n.x',
  ],
  ['a conditional alias', `${O} const q = o.y ? {} : o; q.x = 7;`],
  ['an alias with a fallback', `${O} const q = o || {}; q.x = 7;`],
  [
    'a destructured member with a default',
    `${O} const { n = {} } = o; n.x = 7;`,
    'o.n.x',
  ],
  [
    'a destructured element',
    `${O} const [q] = o.list; q.x = 7;`,
    'o.list[0].x',
  ],
  [
    'an element of a copied list',
    `${O} const l = [...o.list]; l[0].x = 7;`,
    'o.list[0].x',
  ],
  [
    'a rest parameter',
    `${O} const f = (...all) => { all[0].x = 7; }; const q = o; f(q);`,
  ],
  [
    'a method of an object',
    `${O} const h = { init() { const q = o; q.x = 7; } }; h.init();`,
  ],
  [
    'a call behind a condition',
    `${O} const f = new Function('t', 't.x = 7'); const q = o; q && f(q);`,
  ],
  [
    'a changed member that a call gets later',
    `${O} const q = o.n; q.x = 7; const f = Number; f(q);`,
    'o.n.x',
  ],
  ['a deleted property of an alias', `${O} const q = o; delete q.x;`],
  ['an update of an alias', `${O} const q = o; q.x++;`],
  [
    'a mutating method of an alias',
    `${O} const q = o.list; q.push(1);`,
    'o.list.length',
  ],
  [
    'Object.assign on an alias',
    `${O} const q = o; Object.assign(q, { x: 7 });`,
  ],
  [
    'Object.assign in the initializer of another variable',
    `${O} const p = Object.assign(o, { x: 7 });`,
  ],
  [
    'a call that gets an alias',
    `${O} const f = (t) => { t.x = 7; }; const q = o; f(q);`,
  ],
  ['an element of a list', `${O} const l = [o]; l[0].x = 7;`],
  ['a property of an object', `${O} const l = { o }; l.o.x = 7;`],
  ['a rest of a list', `${O} const [, ...r] = [1, o]; r[0].x = 7;`],
  ['a nested member of a copy', `${O} const c = { ...o }; c.n.x = 7;`, 'o.n.x'],
  ['a write in a block', `${O} if (o) { o.x = 7; }`],
  ['an alias in a block', `${O} if (o) { const q = o; q.x = 7; }`],
  ['a call in a block', `${O} const f = (t) => { t.x = 7; }; if (o) { f(o); }`],
  ['a write in a for...in loop', `${O} for (const k in { x: 1 }) o[k] = 7;`],
  ['a for...of loop', `${O} for (const q of [o, o.n]) q.x = 7;`],
  ['a write in a try block', `${O} try { o.x = 7; } catch {}`],
  [
    'an alias in a called function',
    `${O} function f() { const q = o; q.x = 7; } f();`,
  ],
  [
    'a function called in an initializer',
    `${O} const f = (t) => { t.x = 7; return t; }; const p = f(o);`,
  ],
  [
    'a function invoked in an initializer',
    `${O} const p = ((t) => { t.x = 7; return t; })(o);`,
  ],
  [
    'a callback that gets an element',
    `${O} const l = [o]; l.forEach((t) => { t.x = 7; });`,
  ],
  [
    'a loop that walks a chain',
    `${O} const a = o; a.n.up = a; let q = a.n; while (q.up) { q = q.up; q.x = 7; break; }`,
  ],
  [
    'the second parameter',
    `${O} const f = (a, t) => { t.x = 7; }; const q = o; f(1, q);`,
  ],
  [
    'a later argument in a rest parameter',
    `${O} const f = (...all) => { all[1].x = 7; }; const q = o; f(1, q);`,
  ],
  ['the first branch of a condition', `${O} const q = o ? o : {}; q.x = 7;`],
  ['the right side of an operator', `${O} const q = null ?? o; q.x = 7;`],
  [
    'a variable that names another object later',
    `${O} let q = o; q.x = 7; q = {};`,
  ],
  ['a list with a hole', `${O} const l = [, o]; l[1].x = 7;`],
  [
    'an element, and then the list itself',
    `${O} const l = [o]; l[0].x = 7; l.push(1);`,
  ],
  [
    'an object that holds the object deeply',
    `${O} const l = { a: { b: { o } } }; const m = l; m.a.b.o.x = 7;`,
  ],
  [
    'a callback in a called function',
    `${O} function f() { const q = o; [1].forEach(() => { q.x = 7; }); } f();`,
  ],
  [
    'a callback that uses a name of a loop',
    `${O} for (const q of [o]) { ['x'].forEach((k) => { q[k] = 7; }); }`,
  ],
  [
    'a function that uses a name of a block',
    `${O} { const q = o; const f = () => { q.x = 7; }; f(); }`,
  ],
  [
    'a call that gets a name of a block',
    `${O} const f = new Function('t', 't.x = 7'); if (o) { const q = o; f(q); }`,
  ],
  [
    'a call under void',
    `${O} const f = new Function('t', 't.x = 7'); const q = o; void f(q);`,
  ],
  [
    'a function inside a called function',
    `${O} const f = (t) => { const g = () => { t.x = 7; }; g(); }; const q = o; f(q);`,
  ],
  [
    'one of two functions with the same name',
    `${O} function f() {} { const f = (t) => { t.x = 7; }; const q = o; f(q); }`,
  ],
];

const reboundCases: [name: string, source: string][] = [
  [
    'a component that another one replaces',
    "let n = { __wyw_meta: { className: 'n', extends: null } }; if (n) { n = { __wyw_meta: { className: 'm', extends: n } }; }",
  ],
  ['an assignment in a block', 'let n = 1; if (n) { n = 7; }'],
  ['an update in a loop', 'let n = 1; for (const i of [1, 2]) n += i;'],
  ['a loop that assigns the name', 'let n = 1; for (n of [1, 7]);'],
  ['a loop over keys that assigns the name', 'let n = 1; for (n in { x: 1 });'],
  [
    'a new object that is changed at once',
    'let n = 1; if (n) { n = {}; n.x = 7; }',
  ],
];

// What esbuild makes of `{ ...a, ...b }`.
const SPREAD = `
  const define = (obj, key, value) => key in obj
    ? Object.defineProperty(obj, key, { value })
    : obj[key] = value;
  const spread = (a, b) => {
    for (var key in b || (b = {})) define(a, key, b[key]);
    return a;
  };
`;

const unchangedCases: [name: string, source: string, read?: string][] = [
  [
    'members that a component gets later',
    `const o = { __wyw_meta: { className: 'o', extends: null } }; if (o) { o.displayName = 'O'; } const q = o; q.parts = {}; const all = { o }; all.o.x = 7;`,
    'o',
  ],
  [
    'a compiled spread of the object',
    `${O} ${SPREAD} const c = spread({}, o);`,
  ],
  [
    'a compiled spread beside the object',
    `${O} ${SPREAD} const c = spread({ o }, { y: 1 });`,
  ],
  [
    'built-in calls that change nothing',
    `${O} const q = o; if (o) { Object.freeze(q); [].push(q); }`,
  ],
  ['an alias that is only read', `${O} const q = o; const y = q.x + 1;`],
  ['a changed copy', `${O} const c = { ...o }; c.x = 7;`],
  [
    'a changed list that holds the object',
    `${O} const l = [o]; l.push(1); l[1] = 2;`,
  ],
  [
    'a changed object that holds the object',
    `${O} const l = { o }; l.name = 'l'; l.o = null;`,
  ],
  [
    'a changed object that holds the object deeper',
    `${O} const l = { a: { o } }; l.y = 1; l.a.y = 1;`,
  ],
  [
    'Object.assign on an object that holds the object',
    `${O} const l = Object.assign({ o }, { y: 1 });`,
  ],
  [
    'a static property of a compiled class',
    `${O} function C() {} C.sizes = o; C.prototype.render = function () {};`,
  ],
  [
    'operators that only read',
    `${O} const q = o; const y = -q.x; const t = typeof q.n;`,
  ],
  [
    'a loop over the keys of an object that holds the object',
    `${O} for (const k in { o }) { k.x = 1; }`,
  ],
  ['a changed rest object', `${O} const { x, ...r } = o; r.y = 7;`],
  ['a rebound alias', `${O} let q = o; q = 7;`],
  ['a changed sibling', `${O} const s = { x: 2 }; const l = [o, s]; s.x = 7;`],
  [
    'a call in the initializer of another variable',
    `${O} const f = JSON.stringify; const p = f(o);`,
  ],
  [
    'a method called in an initializer',
    `${O} const p = Object.keys(o).concat(o.x);`,
  ],
  [
    'a member passed to a call',
    `${O} const f = (t) => t; const { x } = o; f(x); if (o) { f(o.x); }`,
  ],
  [
    'a member passed to a call of an unknown function',
    `${O} const f = new Function('t', ''); const { x } = o; f(x);`,
  ],
  [
    'an accumulator of reduce',
    `${O} const p = o.list.reduce((all, i) => { all[i.x] = i; return all; }, {});`,
  ],
  [
    'a callback that reads an element',
    `${O} const p = o.list.map((i) => ({ y: i.x }));`,
  ],
  [
    'a loop that reads the elements',
    `${O} const p = []; for (const i of o.list) p.push(i.x);`,
  ],
  ['a local name of a block', `${O} { const o = {}; o.x = 7; }`],
  [
    'a parameter with the same name',
    `${O} const p = ((o) => { o.x = 7; return o; })({});`,
  ],
  [
    'a function that nothing calls',
    `${O} const f = () => { const q = o; q.x = 7; };`,
  ],
  [
    'a primitive that another object holds',
    `const o = 'a'; const C = {}; C.o = o; const p = C; p.y = 7;`,
    'o',
  ],
  ['a rebound destructured member', `${O} let { x, n } = o; x = 7; n = {};`],
  [
    'console.log',
    `${O} const console = { log() {} }; const q = o; console.log(q);`,
  ],
  [
    'a part of a part passed to a call',
    `${O} const f = new Function('t', ''); const q = o.n; const r = q; f(r);`,
  ],
];

const resolveChange = (source: string, read: string) => {
  const code = `${source}\nexport const V = ${read};`;
  const { program } = parseSync('values.ts', code);
  const target = findExportTarget(program, 'V');
  if (target?.kind !== 'expression') {
    throw new Error(`Cannot find the expression exported as V in ${code}`);
  }

  const dependencies = collectStaticExpressionDependencies(program, target);
  if (!dependencies) {
    throw new Error(`The value of V is refused in ${code}`);
  }

  return dependencies.changedLater;
};

const runModule = (source: string, read: string): unknown =>
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(`${source}\nreturn ${read};`)();

describe('module bindings changed through another name', () => {
  const declared = (read: string) => runModule(O, read);

  it.each(changedCases)(
    'finds a change through %s',
    (_, source, read = 'o.x') => {
      expect(runModule(source, read)).not.toEqual(declared(read));
      expect(resolveChange(source, read)).toMatchObject({ name: 'o' });
    }
  );

  it.each(reboundCases)('finds %s', (_, source) => {
    expect(runModule(source, 'n')).not.toEqual(1);
    expect(resolveChange(source, 'n')).toMatchObject({ name: 'n' });
  });

  it.each(unchangedCases)(
    'finds no change in %s',
    (_, source, read = 'o.x') => {
      if (source.startsWith(O)) {
        expect(runModule(source, read)).toEqual(declared(read));
      }
      expect(resolveChange(source, read)).toBeUndefined();
    }
  );

  it('looks through TypeScript assertions', () => {
    const source = `${O} const q = o as Theme; if (q) { apply(q!); }`;
    expect(resolveChange(source, 'o.x')).toMatchObject({ name: 'o' });
  });

  it('finds a change through an exported alias', () => {
    const source = `${O} export const q = o; q.x = 7;`;
    expect(resolveChange(source, 'o.x')).toMatchObject({ name: 'o' });
  });

  it('does not follow a method with a computed name', () => {
    const source = `${O} const key = 'forEach'; [o][key]((t) => { t.x = 7; });`;
    expect(resolveChange(source, 'o.x')).toBeUndefined();
  });

  it('finds a change through an awaited call', () => {
    const source = `${O} if (o) { await init(o); }`;
    expect(resolveChange(source, 'o.x')).toMatchObject({ name: 'o' });
  });

  it('keeps the imports that the value needs', () => {
    const source =
      "import { b } from './b'; const o = { x: b }; const q = o; q.x = 7;";
    const { program } = parseSync('values.ts', `${source} export { o };`);
    const target = findExportTarget(program, 'o');
    expect(
      target?.kind === 'expression' &&
        collectStaticExpressionDependencies(program, target)
    ).toMatchObject({
      changedLater: { name: 'o' },
      imports: [{ imported: 'b', source: './b' }],
    });
  });

  it('names the first change', () => {
    const source = `${O} const q = o; q.x = 7; const r = o; r.x = 8; f(q);`;
    const { end, start } = resolveChange(source, 'o.x')!.node;
    expect(source.slice(start, end)).toBe('q.x = 7');
  });

  it('names the code that makes the change', () => {
    const source = `${O} const q = o; q.x = 7;`;
    const { end, start } = resolveChange(source, 'o.x')!.node;
    expect(source.slice(start, end)).toBe('q.x = 7');
  });
});
