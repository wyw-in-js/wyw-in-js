import type { CallExpression, Node } from 'oxc-parser';

import type { OxcBinding } from './oxc/declarations';
import type { OxcEdit } from './oxc/fileEdits';

export const isRefreshSignatureCall = (node: Node | null): boolean =>
  node?.type === 'CallExpression' &&
  node.callee.type === 'Identifier' &&
  node.callee.name === '$RefreshSig$';

/**
 * React Fast Refresh declares `var _s = $RefreshSig$()` and writes
 * `_s(Component, 'signature', …)`, which gives the component back. Returns the
 * edits that leave the component alone. The function `_s` stays, because the
 * bodies of components and hooks call it, and does nothing.
 */
export const unwrapRefreshed = (
  call: CallExpression,
  parent: Node | null,
  bindingOf: (identifier: Node) => OxcBinding | null
): OxcEdit[] => {
  const { end, start } = call;
  if (isRefreshSignatureCall(call)) {
    return [{ start, end, value: '((type) => type)' }];
  }

  const [component] = call.arguments;
  const { init = null } = bindingOf(call.callee)?.declarator ?? {};
  if (!component || !isRefreshSignatureCall(init)) {
    return [];
  }

  return parent?.type === 'ExpressionStatement' &&
    component.type === 'Identifier'
    ? [{ start: parent.start, end: parent.end, value: '' }]
    : [
        { start, end: component.start, value: '(' },
        { start: component.end, end, value: ')' },
      ];
};
