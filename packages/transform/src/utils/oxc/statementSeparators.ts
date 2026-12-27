import type { Node, Program } from 'oxc-parser';

import { getOxcNodeChildren } from './ast';
import type { OxcEdit } from './fileEdits';

const TRIVIA_RE = /(?:\s+|\/\/.*|\/\*[\s\S]*?\*\/)*/y;
// First tokens of a statement that also continue an expression above it. `++`
// and `--` do not: a line break in front of them ends the expression. Only a
// class member starts with `*`.
const CONTINUATION_RE = /[([`/*<]|\+(?!\+)|-(?!-)/y;

const skipTrivia = (code: string, position: number): number => {
  TRIVIA_RE.lastIndex = position;
  TRIVIA_RE.test(code);
  return TRIVIA_RE.lastIndex;
};

const isContinuation = (code: string, position: number): boolean => {
  CONTINUATION_RE.lastIndex = position;
  return CONTINUATION_RE.test(code);
};

const endsWithExpression = (node: Node): boolean => {
  switch (node.type) {
    case 'AccessorProperty':
    case 'ExpressionStatement':
    case 'PropertyDefinition':
    case 'ReturnStatement':
    case 'ThrowStatement':
    case 'VariableDeclaration':
      return true;
    case 'ExportNamedDeclaration':
      return node.declaration?.type === 'VariableDeclaration';
    case 'ExportDefaultDeclaration':
      // `() => {}` can be neither called nor indexed without parentheses.
      return node.declaration.type === 'ArrowFunctionExpression'
        ? node.declaration.body.type !== 'BlockStatement'
        : !node.declaration.type.endsWith('Declaration');
    case 'IfStatement':
      return endsWithExpression(node.alternate ?? node.consequent);
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'ForStatement':
    case 'LabeledStatement':
    case 'WhileStatement':
    case 'WithStatement':
      return endsWithExpression(node.body);
    default:
      return false;
  }
};

const findInnermostNode = (root: Node, start: number, end: number): Node => {
  const child = getOxcNodeChildren(root).find(
    (node) => node.start <= start && end < node.end
  );
  return child ? findInnermostNode(child, start, end) : root;
};

/**
 * Returns `edits` with a semicolon after every statement that a removal would
 * otherwise join with the statement behind the removed one:
 *
 *     let count = 1
 *     const removed = 2
 *     ;(() => {})()
 *
 * The parser takes a semicolon on the next line as the end of the statement
 * before it, and a removed function needs no semicolon at all.
 */
export const keepStatementsSeparate = (
  code: string,
  program: Program,
  edits: OxcEdit[]
): OxcEdit[] => {
  const removals = edits.filter(
    ({ end, start, value }) => value === '' && start < end
  );
  const isRemoved = ({ end, start }: Pick<Node, 'end' | 'start'>): boolean =>
    removals.some((removal) => removal.start <= start && end <= removal.end);
  const separators = new Map<number, OxcEdit>();

  removals.forEach((removal) => {
    const next = skipTrivia(code, removal.end);
    if (
      !isContinuation(code, next) ||
      isRemoved({ end: next + 1, start: next })
    ) {
      return;
    }

    const previous = getOxcNodeChildren(
      findInnermostNode(program, removal.start, next)
    ).findLast((node) => node.end <= removal.start && !isRemoved(node));
    if (
      previous &&
      code[previous.end - 1] !== ';' &&
      endsWithExpression(previous)
    ) {
      const { end } = previous;
      separators.set(end, { end, start: end, value: ';' });
    }
  });

  return separators.size > 0 ? [...edits, ...separators.values()] : edits;
};
