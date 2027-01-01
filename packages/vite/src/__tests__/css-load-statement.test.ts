import { hasCssLoadStatement, prependCssLoadStatement } from '../cssAssets';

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

  it('starts a new line after a hashbang that has none', () => {
    expect(prepend('#!/usr/bin/env node')).toBe(
      `#!/usr/bin/env node\n${imported}`
    );
  });

  it('steps over a comment of several lines and an escaped quote', () => {
    expect(prepend('/*\n * MIT\n */\n"use client" /* a\nb */ var a = 1;')).toBe(
      `/*\n * MIT\n */\n"use client"\n${imported} /* a\nb */ var a = 1;`
    );
    expect(prepend(`'it\\'s';"\\"a\\"";var a = 1;`)).toBe(
      `'it\\'s';"\\"a\\"";${imported}var a = 1;`
    );
  });

  it.each([
    '.b',
    ', b',
    '(b)',
    '[b]',
    '`b`',
    '* b',
    '/ b',
    '% b',
    '& b',
    '| b',
    '^ b',
    '< b',
    '> b',
    '== b',
    '? b : c',
    '+ b',
    '- b',
    '!= b',
    'in b',
    'instanceof b',
  ])(
    'sees no directive in a string that the next line continues: %s',
    (rest) => {
      const code = `"use client"\n${rest};\n`;

      expect(prepend(code)).toBe(`${imported}${code}`);
    }
  );

  it.each(['++b', '--b', 'index()', 'instanceofB()'])(
    'sees a directive above a line that starts a new statement: %s',
    (rest) => {
      const code = `\n${rest};\n`;

      expect(prepend(`"use client"${code}`)).toBe(
        `"use client"\n${imported}${code}`
      );
    }
  );
});

describe('hasCssLoadStatement', () => {
  it.each([
    ['a template', 'export const a = `a();import "./button.wyw-in-js.css"`;\n'],
    [
      'a template with a line break after it',
      'export const a = `a();import "./button.wyw-in-js.css";\nb()`;\n',
    ],
    ['a string', `export const a = 'a();import "./button.wyw-in-js.css"';\n`],
    ['a comment', '/* a();import "./button.wyw-in-js.css" */\nvar a = 1;\n'],
  ])('does not take the text of an import in %s for the import', (_, code) => {
    expect(hasCssLoadStatement(code, specifier, 'es')).toBe(false);
  });

  describe.each(['es', 'cjs'])('in %s output', (format) => {
    it.each([
      'var a = 1;\n',
      '"use client";\nvar a = 1;\n',
      '"use client"\nvar a = 1;\n',
      '#!/usr/bin/env node\nvar a = 1;\n',
      '#!/usr/bin/env node\n"use client";var a = 1;\n',
    ])('finds the statement that was added to %j', (code) => {
      expect(hasCssLoadStatement(code, specifier, format)).toBe(false);
      expect(
        hasCssLoadStatement(prepend(code, format), specifier, format)
      ).toBe(true);
    });
  });
});
