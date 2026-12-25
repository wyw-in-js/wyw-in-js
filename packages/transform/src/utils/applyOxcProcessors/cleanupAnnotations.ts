import type { Program } from 'oxc-parser';

import type { OxcEdit } from '../oxc/fileEdits';
import { getOxcProgramComments } from '../parseOxc';
import { collectTopLevelBindings } from './cleanupBindings';
import { expandImportRemovalRange } from './cleanupRemovals';
import { GENERATED_HELPER_NAME_RE } from './shared';

const ANNOTATION_RE = /[#@]__(?:NO_SIDE_EFFECTS|PURE)__/;

/**
 * Collects the annotation comments of the statements in `removals`. Bundlers
 * read such a comment as a mark of the next statement: left behind, it marks
 * a function or a call that has side effects, and the bundler drops the call.
 */
export const collectAnnotationRemovals = (
  code: string,
  program: Program,
  removals: OxcEdit[]
): OxcEdit[] => {
  if (removals.length === 0 || !ANNOTATION_RE.test(code)) {
    return [];
  }

  const comments = getOxcProgramComments(program) ?? [];
  const skippedRanges = new Map(comments.map(({ end, start }) => [start, end]));
  // A generated helper stands between a statement and its comments.
  program.body.forEach((statement) => {
    const names = [...collectTopLevelBindings(statement)];
    if (
      statement.type === 'VariableDeclaration' &&
      names.length > 0 &&
      names.every((name) => GENERATED_HELPER_NAME_RE.test(name))
    ) {
      skippedRanges.set(statement.start, statement.end);
    }
  });

  const findMarkedStatement = (position: number): number => {
    let current = position;
    while (current < code.length) {
      const skippedEnd = skippedRanges.get(current);
      if (skippedEnd === undefined && !/\s/.test(code[current]!)) {
        break;
      }
      current = skippedEnd ?? current + 1;
    }

    return current;
  };

  return comments
    .filter(({ end, value }) => {
      if (!ANNOTATION_RE.test(value)) {
        return false;
      }

      const marked = findMarkedStatement(end);
      return removals.some(
        (removal) =>
          removal.value === '' &&
          removal.start <= marked &&
          marked < removal.end
      );
    })
    .map(({ end, start }) => {
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      return code.slice(lineStart, start).trim() === ''
        ? expandImportRemovalRange(code, start, end)
        : { end, start, value: '' };
    });
};
