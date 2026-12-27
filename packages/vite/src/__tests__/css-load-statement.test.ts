import { prependCssLoadStatement } from '../cssAssets';

const specifier = './button.wyw-in-js.css';
const imported = 'import "./button.wyw-in-js.css";\n';
const required = 'require("./button.wyw-in-js.css");\n';

const prepend = (code: string, format = 'es') =>
  prependCssLoadStatement(code, specifier, format);

describe('prependCssLoadStatement', () => {
  it.each([
    ['es', imported],
    ['cjs', required],
  ])('keeps directives first in %s output', (format, statement) => {
    expect(prepend('"use client";\nvar a = 1;\n', format)).toBe(
      `"use client";${statement}\nvar a = 1;\n`
    );
    expect(prepend(`'use strict';'use client';var a = 1;`, format)).toBe(
      `'use strict';'use client';${statement}var a = 1;`
    );
  });

  it('puts the import between the directive and the imports of the module', () => {
    expect(prepend('"use client";\nimport { a } from "a";\n')).toBe(
      `"use client";${imported}\nimport { a } from "a";\n`
    );
  });

  it('steps over comments and a hashbang around directives', () => {
    const banner = '#!/usr/bin/env node\n/*! MIT; "a"; */\n// b\n';

    expect(prepend(`${banner}"use client" /* c */;\nvar a = 1;`)).toBe(
      `${banner}"use client" /* c */;${imported}\nvar a = 1;`
    );
  });

  it('recognizes a directive that ends without a semicolon', () => {
    expect(prepend("'use client'\nimport { a } from 'a';\n")).toBe(
      `'use client'\n${imported}\nimport { a } from 'a';\n`
    );
    expect(prepend("'use client'\n'use strict'")).toBe(
      `'use client'\n'use strict'\n${imported}`
    );
    expect(prepend("'use client'\n!function () {}();")).toBe(
      `'use client'\n${imported}\n!function () {}();`
    );
  });

  it.each([
    'var a = 1;\n"use client";\n',
    '/* empty css */\nexport const a = 1;\n',
    '"a".trim();\n',
    '"a"\n  .trim();\n',
    '"a" + b;\n',
    '"a"\nin b;\n',
    '',
  ])('starts with the import when there is no directive: %j', (code) => {
    expect(prepend(code)).toBe(`${imported}${code}`);
  });
});
