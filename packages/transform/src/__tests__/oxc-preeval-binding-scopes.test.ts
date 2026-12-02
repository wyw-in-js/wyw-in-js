/* eslint-env jest */
import { removeDangerousCodeWithOxc } from '../utils/dangerousCodeRemoval';
import { addRequireFallbackWithOxc } from '../utils/oxcPreevalTransforms';

const filename = '/test.ts';

const removeDangerousCode = (code: string) =>
  removeDangerousCodeWithOxc(code, filename);

const addRequireFallback = (code: string) =>
  addRequireFallbackWithOxc(code, filename);

describe('preeval bindings follow lexical scopes', () => {
  it.each([
    [
      'a for...of head',
      'for (const window of xs) { use(window.x); } export const b = window.innerWidth;',
      'for (const window of xs) { use(window.x); }',
      'export const b = undefined;',
    ],
    [
      'a switch case',
      'switch (k) { case 1: const document = d; use(document.title); } export const t = document.title;',
      'switch (k) { case 1: const document = d; use(document.title); }',
      'export const t = undefined;',
    ],
    [
      'a catch parameter',
      'try { a(); } catch (window) { use(window.x); } export const w = window.innerWidth;',
      'try { a(); } catch (window) { use(window.x); }',
      'export const w = undefined;',
    ],
    [
      'a var hoisted out of a block to its function',
      'export const v = (() => { { var window = { x: 1 }; } return window.x; })(); export const w = window.innerWidth;',
      'export const v = (() => { { var window = { x: 1 }; } return window.x; })();',
      'export const w = undefined;',
    ],
    [
      'a namespace body',
      'namespace N { const window = {}; use(window); } export const w = window.innerWidth;',
      'namespace N { const window = {}; use(window); }',
      'export const w = undefined;',
    ],
    [
      'a declare global block',
      'declare global { var document: any } export const t = document.title;',
      'declare global { var document: any }',
      'export const t = undefined;',
    ],
    [
      'a class static block',
      'class A { static { const document = make(); use(document.title); } } export const t = document.title;',
      'class A { static { const document = make(); use(document.title); } }',
      'export const t = undefined;',
    ],
  ])(
    'keeps a global shadowed in %s local and still removes the top-level read',
    (_description, code, local, removed) => {
      const result = removeDangerousCode(code);

      expect(result).toContain(local);
      expect(result).toContain(removed);
    }
  );

  it.each([
    "declare const c: boolean; if (c) { function fetch() { return 1; } } export const d = fetch('/x');",
    "if (c) { function fetch() { return 1; } } export const d = fetch('/x');",
  ])(
    'does not let a function declared in a block shadow a global outside the block: %s',
    (code) => {
      const result = removeDangerousCode(code);

      expect(result).toContain('if (c) { function fetch() { return 1; } }');
      expect(result).toContain('export const d = undefined;');
    }
  );

  it.each([
    'declare const c: boolean; if (c) { function window() {} } export const w = window.innerWidth;',
    'if (c) { function window() {} } export const w = window.innerWidth;',
  ])(
    'still removes a global read next to a block-level function of the same name: %s',
    (code) => {
      expect(removeDangerousCode(code)).toContain(
        'export const w = undefined;'
      );
    }
  );

  it('keeps a call of an outer local binding next to a block-level function of the same name', () => {
    const code =
      "declare function make(): any; const fetch = make(); if (c) { function fetch() {} } export const d = fetch('/x');";

    expect(removeDangerousCode(code)).toBe(code);
  });
});

describe('require fallback follows lexical scopes', () => {
  it.each([
    [
      'a catch parameter',
      'try {} catch (require) { require(p); } require(q);',
      'try {} catch (require) { require(p); } require(q, true);',
    ],
    [
      'a for...of head',
      'for (const require of fns) require(p); require(q);',
      'for (const require of fns) require(p); require(q, true);',
    ],
    [
      'a switch case',
      'switch (k) { case 1: const require = f; require(p); } require(q);',
      'switch (k) { case 1: const require = f; require(p); } require(q, true);',
    ],
    [
      'a block',
      '{ const require = f; require(p); } require(q);',
      '{ const require = f; require(p); } require(q, true);',
    ],
    [
      'a class static block',
      'class A { static { const require = f; require(p); } } require(q);',
      'class A { static { const require = f; require(p); } } require(q, true);',
    ],
  ])(
    'leaves require shadowed in %s alone and marks the outer call',
    (_description, code, expected) => {
      expect(addRequireFallback(code)).toBe(expected);
    }
  );

  it('does not let a block-level function named require shadow require outside the block', () => {
    expect(
      addRequireFallback('if (c) { function require() {} } require(p);')
    ).toBe('if (c) { function require() {} } require(p, true);');
  });

  it.each([
    [
      'an outer const declared before the block',
      "const p = './a.js'; if (c) { function p() {} } require(p);",
      'const p = \'./a.js\'; if (c) { function p() {} } require("./a.js");',
    ],
    [
      'an outer const declared after the block',
      "if (c) { function p() {} } const p = './a.js'; require(p);",
      'if (c) { function p() {} } const p = \'./a.js\'; require("./a.js");',
    ],
    [
      'a call in the function that holds the block',
      "const p = './a.js'; function f() { if (c) { function p() {} } require(p); }",
      'const p = \'./a.js\'; function f() { if (c) { function p() {} } require("./a.js"); }',
    ],
    [
      'a call outside the function that holds the block',
      "const p = './a.js'; function f() { if (c) { function p() {} } } require(p);",
      'const p = \'./a.js\'; function f() { if (c) { function p() {} } } require("./a.js");',
    ],
    [
      'a call inside the block, where the name is the function',
      "const p = './a.js'; if (c) { function p() {} require(p); }",
      "const p = './a.js'; if (c) { function p() {} require(p, true); }",
    ],
  ])(
    'binds a block-level function only in its block for %s',
    (_description, code, expected) => {
      expect(addRequireFallback(code)).toBe(expected);
    }
  );

  it('folds a name shadowed inside a switch case separately from the outer one', () => {
    expect(
      addRequireFallback(
        "const p = './a.js'; switch (k) { case 1: const p = './b.js'; require(p); } require(p);"
      )
    ).toBe(
      'const p = \'./a.js\'; switch (k) { case 1: const p = \'./b.js\'; require("./b.js"); } require("./a.js");'
    );
  });

  it('does not fold a namespace const outside the namespace', () => {
    expect(
      addRequireFallback("namespace N { const p = './a.js'; } require(p);")
    ).toBe("namespace N { const p = './a.js'; } require(p, true);");
  });

  it('folds an outer const past a namespace const of the same name', () => {
    expect(
      addRequireFallback(
        "const p = './outer.js'; namespace N { const p = './inner.js'; } require(p);"
      )
    ).toBe(
      "const p = './outer.js'; namespace N { const p = './inner.js'; } require(\"./outer.js\");"
    );
  });

  it('folds a namespace const inside its namespace', () => {
    expect(
      addRequireFallback("namespace N { const p = './a.js'; require(p); }")
    ).toBe('namespace N { const p = \'./a.js\'; require("./a.js"); }');
  });
});

describe('dangerous-code removal in TypeScript runtime bodies', () => {
  it.each([
    [
      'an enum member initializer',
      'export enum E { A = window.innerWidth }',
      'A = undefined',
    ],
    [
      'an exported namespace',
      'export namespace N { export const w = document.title; }',
      'export const w = undefined;',
    ],
    ['export =', 'export = window.innerWidth', 'export = undefined'],
  ])('removes a browser global read in %s', (_description, code, removed) => {
    const result = removeDangerousCode(code);

    expect(result).toContain(removed);
    expect(result).not.toMatch(/\b(window|document)\b/);
  });

  it('does not treat an enum member named after a global as a read of it', () => {
    const code = 'export enum E { window = 1 }';

    expect(removeDangerousCode(code)).toBe(code);
  });

  it.each([
    "export enum S { localStorage = 'a', def = localStorage }",
    'export enum W { window = 1, B = window }',
    "export enum S { localStorage = 'a' } export enum S { def = localStorage }",
    "export enum S { def = localStorage } export enum S { localStorage = 'a' }",
    "export enum S { 'localStorage' = 'a', def = localStorage }",
    "export enum S { 'window' = 1, B = window }",
    "export enum S { [`localStorage`] = 'a', def = localStorage }",
    "export enum S { ['localStorage'] = 'a', def = localStorage }",
  ])('resolves a member read by another member to the member: %s', (code) => {
    expect(removeDangerousCode(code)).toBe(code);
  });

  it('resolves a member to the member next to a removed top-level read of the same global', () => {
    expect(
      removeDangerousCode(
        'export const w = window.innerWidth; export enum E { innerWidth = 1, half = innerWidth / 2 }'
      )
    ).toBe(
      'export const w = undefined; export enum E { innerWidth = 1, half = innerWidth / 2 }'
    );
  });

  it('resolves a member to the member past a derived dangerous binding of the same name', () => {
    expect(
      removeDangerousCode(
        'const theme = window.innerWidth; export enum E { theme = 1, B = theme }'
      )
    ).toContain('export enum E { theme = 1, B = theme }');
  });

  it('lets import = require shadow a global', () => {
    const code =
      "import window = require('./w'); export const x = window.innerWidth;";

    expect(removeDangerousCode(code)).toBe(code);
  });
});
