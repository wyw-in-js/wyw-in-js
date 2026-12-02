import type { CallExpression, Expression, Node, Program } from 'oxc-parser';

import {
  createOxcBindingScope,
  declareOxcBindings,
  type OxcBinding,
  type OxcBindingScope,
} from './oxc/declarations';
import { visitOxcLexicalScopes } from './oxc/lexicalScopes';
import { getMemberPropertyName, unwrapExpression } from './oxcPreevalSyntax';

/**
 * A `const` binding whose initializer can be folded. `init` is evaluated in
 * `binding.scope`, the lexical scope of the declaration, never in the scope
 * of the reference.
 */
type ConstantBinding = OxcBinding & {
  declarator: OxcBinding['declarator'] & { init: Expression };
};

// Any other binding is not a foldable constant: `let`/`var`, params,
// functions, classes, imports, enum members, duplicates. It still shadows
// every outer binding with the same name.
const isConstantBinding = (binding: OxcBinding): binding is ConstantBinding =>
  binding.kind === 'const' &&
  binding.runtime &&
  !binding.ambient &&
  !binding.redeclared &&
  binding.declarator?.id.type === 'Identifier' &&
  !!binding.declarator.init;

const resolveConstant = (
  name: string,
  position: number,
  scope: OxcBindingScope
): ConstantBinding | null => {
  let current: OxcBindingScope | null = scope;
  let deferred = false;
  while (current) {
    const binding = current.bindings.get(name);
    if (binding) {
      // Without a function boundary between the reference and the
      // declaration, a read before the declarator runs hits the TDZ.
      return isConstantBinding(binding) &&
        (deferred || position >= binding.declarator.end)
        ? binding
        : null;
    }

    deferred = deferred || current.functionBoundary;
    current = current.parent;
  }

  return null;
};

const isConcatenable = (value: unknown): value is string | number =>
  typeof value === 'string' || typeof value === 'number';

const evaluateStaticValue = (
  node: Expression,
  scope: OxcBindingScope,
  seen: Set<OxcBinding>
): unknown | undefined => {
  const expression = unwrapExpression(node);

  if (expression.type === 'Literal') {
    return expression.value;
  }

  if (expression.type === 'TemplateLiteral') {
    let result = '';

    for (let idx = 0; idx < expression.quasis.length; idx += 1) {
      result += expression.quasis[idx]?.value.cooked ?? '';

      const nextExpression = expression.expressions[idx];
      if (nextExpression) {
        const value = evaluateStaticValue(nextExpression, scope, seen);
        if (!isConcatenable(value)) {
          return undefined;
        }

        result += String(value);
      }
    }

    return result;
  }

  if (expression.type === 'Identifier') {
    const binding = resolveConstant(expression.name, expression.start, scope);
    if (!binding || seen.has(binding)) {
      return undefined;
    }

    seen.add(binding);
    const value = evaluateStaticValue(
      binding.declarator.init,
      binding.scope,
      seen
    );
    seen.delete(binding);
    return value;
  }

  if (expression.type === 'BinaryExpression' && expression.operator === '+') {
    const left = evaluateStaticValue(expression.left, scope, seen);
    const right = evaluateStaticValue(expression.right, scope, seen);

    if (typeof left === 'number' && typeof right === 'number') {
      return left + right;
    }

    if (isConcatenable(left) && isConcatenable(right)) {
      return `${left}${right}`;
    }

    return undefined;
  }

  if (
    expression.type === 'CallExpression' &&
    expression.callee.type === 'MemberExpression'
  ) {
    const objectValue = evaluateStaticValue(
      expression.callee.object,
      scope,
      seen
    );
    const propertyName = getMemberPropertyName(expression.callee);
    if (typeof objectValue !== 'string' || !propertyName) {
      return undefined;
    }

    if (expression.arguments.length === 0) {
      if (propertyName === 'toLowerCase') {
        return objectValue.toLowerCase();
      }

      if (propertyName === 'toUpperCase') {
        return objectValue.toUpperCase();
      }

      if (propertyName === 'trim') {
        return objectValue.trim();
      }
    }

    if (propertyName === 'concat') {
      const args = expression.arguments.map((argument) =>
        argument.type === 'SpreadElement'
          ? undefined
          : evaluateStaticValue(argument, scope, seen)
      );
      if (!args.every(isConcatenable)) {
        return undefined;
      }

      return objectValue.concat(...args.map((value) => String(value)));
    }
  }

  return undefined;
};

/**
 * Statically evaluates the first argument of each `require(...)` call.
 *
 * Identifiers fold only through `const` bindings, resolved lexically from the
 * call site and evaluated in the scope of their declaration. Any shadowing
 * declaration that is not a foldable `const` makes the specifier unknown, so
 * a call is absent from the result instead of folding to a wrong constant.
 */
export const evaluateOxcRequireSpecifiers = (
  program: Program,
  calls: readonly CallExpression[]
): Map<CallExpression, string> => {
  const pending = new Set<Node>(calls);
  const callScopes = new Map<CallExpression, OxcBindingScope>();

  visitOxcLexicalScopes<OxcBindingScope>(
    program,
    null,
    createOxcBindingScope,
    (node, scope, _parent, ancestors, runtime) => {
      declareOxcBindings(node, scope, runtime, ancestors);
      if (pending.has(node)) {
        callScopes.set(node as CallExpression, scope);
      }
    }
  );

  const specifiers = new Map<CallExpression, string>();
  callScopes.forEach((scope, call) => {
    const [firstArg] = call.arguments;
    if (!firstArg || firstArg.type === 'SpreadElement') {
      return;
    }

    const value = evaluateStaticValue(firstArg, scope, new Set());
    if (typeof value === 'string') {
      specifiers.set(call, value);
    }
  });

  return specifiers;
};
