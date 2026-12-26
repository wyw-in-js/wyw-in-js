import { readFileSync } from 'fs';

import type { Node } from 'oxc-parser';

import { stripQueryAndHash } from '@wyw-in-js/shared';

import { getOxcNodeChildren } from '../../../utils/oxc/ast';
import { createOxcLocationLookup } from '../../../utils/oxc/sourceLocations';
import { parseProgram } from './environment';
import type {
  LaterChange,
  StaticExportMemo,
  StaticExpressionDependencies,
} from './types';

const findSameNodes = (
  code: string,
  filename: string,
  type: string,
  text: string
): Node[] => {
  const result: Node[] = [];
  const visit = (node: Node): void => {
    if (node.type === type && code.slice(node.start, node.end) === text) {
      result.push(node);
    }

    getOxcNodeChildren(node).forEach(visit);
  };

  visit(parseProgram(code, filename));
  return result;
};

/**
 * The place of a node in the file. A bundler or a processor may have changed
 * the code. The node is then looked up in the file by its text, and there is no
 * place if the file or the code has the same text more than once.
 */
const findPlace = (
  filename: string,
  code: string,
  { end, start, type }: Node
): LaterChange['place'] => {
  const path = stripQueryAndHash(filename);
  let file = code;
  try {
    file = readFileSync(path, 'utf8');
  } catch {
    // A virtual module has no other code.
  }

  if (file === code) {
    return createOxcLocationLookup(code)(start);
  }

  const text = code.slice(start, end);
  try {
    const [node, ...others] = findSameNodes(file, path, type, text);
    return node &&
      others.length === 0 &&
      findSameNodes(code, path, type, text).length === 1
      ? createOxcLocationLookup(file)(node.start)
      : undefined;
  } catch {
    // The file is not JavaScript.
    return undefined;
  }
};

/**
 * Notes that a value was computed from a declaration although the file may
 * change it later. Earlier versions did not notice such a change, and running
 * the file can stop a build that passed. So the value stays, with a warning.
 */
export const addLaterChange = (
  memo: StaticExportMemo,
  filename: string,
  code: string,
  { changedLater }: StaticExpressionDependencies
): void => {
  // TODO(3.0): refuse the value instead, in every caller: "hybrid" will then
  // run the file and "static" will stop the build; this is a breaking change.
  if (changedLater) {
    const { name, node } = changedLater;
    memo.laterChanges.add({
      filename,
      name,
      place: findPlace(filename, code, node),
    });
  }
};

/** For values that no style reads from the result of the resolution. */
export const withoutLaterChanges = (
  memo: StaticExportMemo
): StaticExportMemo => ({ ...memo, laterChanges: new Set() });
