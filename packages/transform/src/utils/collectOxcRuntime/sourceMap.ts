import { createRequire } from 'node:module';

import { SourceMapGenerator, type RawSourceMap } from 'source-map';

import type { OxcEdit, OxcEditHistory } from '../oxc/fileEdits';
import {
  createOxcLocationLookup,
  isLineBreakEnd,
} from '../oxc/sourceLocations';

type RemappingFn = (
  input: RawSourceMap | RawSourceMap[],
  loader: (source: string, context: unknown) => RawSourceMap | null | undefined
) => RawSourceMap;

const remapping = createRequire(import.meta.url)(
  '@jridgewell/remapping'
) as RemappingFn;

const countLines = (code: string): number => code.split('\n').length;

// Map increasing offsets back through one edit pass. Replacements belong to
// the start of the replaced expression. Inserted imports have no source.
const originalOffsets = (edits: readonly OxcEdit[]) => {
  let index = 0;
  let delta = 0;
  return (offset: number): number => {
    while (index < edits.length) {
      const { start, end, value } = edits[index]!;
      if (offset < start + delta) break;
      if (offset < start + delta + value.length) {
        return start === end ? -1 : start;
      }

      delta += value.length - (end - start);
      index += 1;
    }

    return offset - delta;
  };
};

const createEditedSourceMap = (
  generatedCode: string,
  originalCode: string,
  filename: string,
  history: OxcEditHistory
): RawSourceMap => {
  const generator = new SourceMapGenerator({ file: filename });
  const loc = createOxcLocationLookup(originalCode);
  const passes = history.map(originalOffsets).reverse();
  let line = 1;
  let column = 0;
  let previous = -1;

  for (let i = 0; i < generatedCode.length; i += 1) {
    if (isLineBreakEnd(generatedCode, i)) {
      line += 1;
      column = 0;
    } else {
      let offset = i;
      for (let j = 0; j < passes.length && offset !== -1; j += 1) {
        offset = passes[j]!(offset);
      }
      if (offset !== -1 && (column === 0 || offset !== previous)) {
        generator.addMapping({
          generated: { column, line },
          original: loc(offset),
          source: filename,
        });
      }
      previous = offset;
      column += 1;
    }
  }

  generator.setSourceContent(filename, originalCode);
  return generator.toJSON() as RawSourceMap;
};

const createLineSourceMap = (
  generatedCode: string,
  originalCode: string,
  filename: string
): RawSourceMap => {
  const generator = new SourceMapGenerator({
    file: filename,
  });
  const generatedLines = countLines(generatedCode);
  const originalLines = countLines(originalCode);

  for (let line = 1; line <= generatedLines; line += 1) {
    generator.addMapping({
      generated: {
        column: 0,
        line,
      },
      original: {
        column: 0,
        line: Math.min(line, originalLines),
      },
      source: filename,
    });
  }

  generator.setSourceContent(filename, originalCode);

  return generator.toJSON() as RawSourceMap;
};

export const createComposedRuntimeSourceMap = (
  generatedCode: string,
  originalCode: string,
  filename: string,
  inputSourceMap?: RawSourceMap,
  history?: OxcEditHistory
): RawSourceMap => {
  const runtimeMap = history
    ? createEditedSourceMap(generatedCode, originalCode, filename, history)
    : createLineSourceMap(generatedCode, originalCode, filename);
  if (!inputSourceMap) {
    return runtimeMap;
  }

  const composed = remapping([runtimeMap, inputSourceMap], () => null);
  return {
    ...composed,
    file: runtimeMap.file,
  } as RawSourceMap;
};
