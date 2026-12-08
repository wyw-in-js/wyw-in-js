import path from 'path';

import { SourceMapConsumer, SourceMapGenerator } from 'source-map';

import { createFakeHostSessions, css as hostCss } from './transformMock';

const fake = createFakeHostSessions();

const loadWywInJS = () => import('../index?css-sourcemap-test');

jest.mock('vite', () => require('./viteMock').createViteMock());

jest.mock('@wyw-in-js/transform', () =>
  require('./transformMock').createTransformMock(fake)
);

// A stylesheet of the engine, with a comment over two lines, and its map,
// written by hand: each rule maps to where its template starts in the source.
const cssText = [
  '.first {',
  '  /* two',
  'lines */',
  '  color: red;',
  '}',
  '.second {',
  '  color: blue;',
  '}',
].join('\n');

const selectors = ['.first', '.second'];

const cssSourceMap = (source: string) => {
  const generator = new SourceMapGenerator({ file: 'entry.wyw-in-js.css' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    name: '.first',
    original: { line: 3, column: 14 },
    source,
  });
  generator.addMapping({
    generated: { line: 6, column: 0 },
    name: '.second',
    original: { line: 7, column: 15 },
    source,
  });
  return generator.toString();
};

const marker = 'sourceMappingURL=data:application/json;base64,';

const generatedLines = async (css: string) => {
  const start = css.indexOf(marker) + marker.length;
  const end = css.indexOf('*/', start);
  const consumer = await new SourceMapConsumer(
    JSON.parse(Buffer.from(css.slice(start, end), 'base64').toString())
  );
  const lines: Record<string, number> = {};
  try {
    consumer.eachMapping((mapping) => {
      if (mapping.name === null) {
        throw new Error(`Mapping at line ${mapping.generatedLine} has no name`);
      }
      lines[mapping.name] = mapping.generatedLine;
    });
  } finally {
    consumer.destroy();
  }
  return lines;
};

const selectorEnd = new Set([')', ':', ',', '{', ' ']);

const startsWithSelector = (line: string, prefix: string, selector: string) =>
  line.startsWith(prefix + selector) &&
  selectorEnd.has(line.charAt(prefix.length + selector.length));

const lineNumber = (css: string, prefix: string, selector: string) => {
  const index = css
    .split('\n')
    .findIndex((line) => startsWithSelector(line, prefix, selector));
  if (index === -1) {
    throw new Error(`No line starts with ${prefix}${selector}`);
  }
  return index + 1;
};

const actualLines = (css: string) =>
  Object.fromEntries(
    selectors.map((selector) => [selector, lineNumber(css, '', selector)])
  );

describe('vite CSS source map', () => {
  beforeEach(() => {
    fake.reset();
  });

  it('points every mapping at the line where its rule starts', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const root = process.cwd();
    const entryId = path.join(root, 'src', 'entry.tsx');
    const cssFilename = path.posix.join(
      root.split(path.sep).join(path.posix.sep),
      'src',
      'entry.wyw-in-js.css'
    );

    const plugin = wywInJS({ sourceMap: true, keepComments: true });
    plugin.configResolved?.({
      root,
      mode: 'development',
      command: 'serve',
      base: '/',
      createResolver: () => jest.fn().mockResolvedValue(undefined),
    } as any);

    fake.answer = () => ({
      changed: true,
      code: 'export const x = 1;',
      css: hostCss(cssText, cssSourceMap(entryId)),
    });

    await plugin.transform?.call(
      { warn: jest.fn() } as any,
      'console.log("test")',
      entryId
    );

    const css = String(plugin.load?.call({} as any, cssFilename));

    expect(await generatedLines(css)).toEqual(actualLines(css));
  });
});
