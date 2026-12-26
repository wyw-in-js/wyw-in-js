import type { Node, Program } from 'oxc-parser';

import { appendOxcAssignmentTargetLeaves } from '../../../utils/oxc/assignmentTargets';
import type { OxcAssignmentTargetLeaf } from '../../../utils/oxc/assignmentTargets';
import { collectOxcPatternIdentifierNames } from '../../../utils/oxc/patterns';
import { isOxcFunctionLike } from '../../../utils/oxc/runtimeSemantics';
import {
  getLoadTimeCallables,
  mutatingMethodNames,
  staticMethodName,
} from '../../../utils/oxcShaker/callableMutations';
import {
  collectModuleReferences,
  forEachModuleExecutedNode,
  getMutationCallTargetNode,
  unwrapAliasExpression,
} from '../../../utils/oxcShaker/executableIndex';

/**
 * An object that a value has in common with the binding `name`. A change
 * `depth` levels below the value is `depth + shift` levels below the binding,
 * and reaches it only from the depth `from` on. `[o]` is an array of its own,
 * and one level down it holds `o`: `{ from: 1, name: 'o', shift: -1 }`.
 */
type SharedObject = { from: number; name: string; shift: number };

type Change = {
  /** `Infinity` for an object that a call gets and may change anywhere. */
  depth: number;
  name: string;
  node: Node;
};

type FoundChange = {
  node: Node;
  /** The binding gets another value; otherwise its object is changed. */
  rebound: boolean;
};

/** Gives a name that is local to a statement or a function a key of its own. */
type Scope = (name: string) => string;

const REBOUND = -1;
// `node = node.parent` in a loop would otherwise go down without end.
const MAX_DEPTH = 8;

const throughMember = (shared: SharedObject[]): SharedObject[] =>
  shared.map(({ from, name, shift }) => ({
    from: Math.max(from - 1, 0),
    name,
    shift: shift + 1,
  }));

// Of a part, nobody knows whether it is an object that a call can change or a
// primitive; a write proves that it is an object.
const isReached = (depth: number, { from, shift }: SharedObject): boolean =>
  depth >= from && (depth !== Infinity || shift <= 0);

const collectSharedObjects = (
  value: Node,
  scope: Scope,
  from = 0,
  shift = 0
): SharedObject[] => {
  const current = unwrapAliasExpression(value);
  const collect = (part: Node): SharedObject[] =>
    collectSharedObjects(part, scope, from, shift);
  const collectHeld = (part: Node, depth: number): SharedObject[] =>
    collectSharedObjects(part, scope, Math.max(from, 1 - shift), depth);

  switch (current.type) {
    case 'Identifier':
      return [{ from, name: scope(current.name), shift }];
    case 'MemberExpression':
      return collectSharedObjects(current.object, scope, from, shift + 1);
    case 'ConditionalExpression':
      return [...collect(current.consequent), ...collect(current.alternate)];
    case 'LogicalExpression':
      return [...collect(current.left), ...collect(current.right)];
    case 'ArrayExpression':
      return current.elements.flatMap((element) => {
        if (!element) {
          return [];
        }

        return element.type === 'SpreadElement'
          ? collectHeld(element.argument, shift)
          : collectHeld(element, shift - 1);
      });
    case 'ObjectExpression':
      return current.properties.flatMap((property) =>
        property.type === 'SpreadElement'
          ? collectHeld(property.argument, shift)
          : collectHeld(property.value, shift - 1)
      );
    default:
      return [];
  }
};

type CallNode = Extract<Node, { type: 'CallExpression' }>;

/** The object that `list.push()`, `Object.assign()` and the like change. */
const getBuiltInTarget = (call: CallNode): Node | null => {
  const callee = unwrapAliasExpression(call.callee);
  const method = staticMethodName(callee);
  return callee.type === 'MemberExpression' &&
    method &&
    mutatingMethodNames.has(method)
    ? callee.object
    : getMutationCallTargetNode(call);
};

/** `f(o);`, `on && f(o);`, `await f(o);`: a call whose result nothing reads. */
const getEffectCall = (expression: Node): CallNode | null => {
  const current = unwrapAliasExpression(expression);
  if (current.type === 'LogicalExpression') {
    return getEffectCall(current.right);
  }
  if (
    current.type === 'AwaitExpression' ||
    (current.type === 'UnaryExpression' && current.operator === 'void')
  ) {
    return getEffectCall(current.argument);
  }

  return current.type === 'CallExpression' ? current : null;
};

const findAliasedChanges = (
  program: Program
): ReadonlyMap<string, FoundChange> => {
  const aliases = new Map<string, SharedObject[]>();
  const writes: Change[] = [];
  const passes: Change[] = [];
  const loadTime = getLoadTimeCallables(program);

  const addAliases = (name: string, shared: SharedObject[]): void => {
    const known = aliases.get(name);
    if (known) {
      known.push(...shared);
    } else {
      aliases.set(name, [...shared]);
    }
  };

  const link = (
    pattern: Node | null | undefined,
    shared: SharedObject[],
    scope: Scope
  ): void => {
    if (!pattern || shared.length === 0) {
      return;
    }

    switch (pattern.type) {
      case 'Identifier':
        addAliases(scope(pattern.name), shared);
        break;
      case 'AssignmentPattern':
        link(pattern.left, shared, scope);
        break;
      case 'RestElement':
        link(
          pattern.argument,
          shared.map((item) => ({ ...item, from: Math.max(item.from, 1) })),
          scope
        );
        break;
      case 'ObjectPattern':
        pattern.properties.forEach((property) =>
          property.type === 'RestElement'
            ? link(property, shared, scope)
            : link(property.value, throughMember(shared), scope)
        );
        break;
      case 'ArrayPattern':
        pattern.elements.forEach((element) =>
          link(
            element,
            element?.type === 'RestElement' ? shared : throughMember(shared),
            scope
          )
        );
        break;
      default:
    }
  };

  const statementScopes = new Map<Node, Scope>();
  const statementScope = (statement: Node): Scope => {
    let moduleNames: Set<string> | null = null;
    const scope: Scope =
      statementScopes.get(statement) ??
      ((name) => {
        if (!moduleNames) {
          moduleNames = collectModuleReferences(statement, program.body);
          const declaration =
            statement.type === 'ExportNamedDeclaration'
              ? statement.declaration
              : statement;
          if (declaration?.type === 'VariableDeclaration') {
            declaration.declarations
              .flatMap(({ id }) => collectOxcPatternIdentifierNames(id))
              .forEach((declared) => moduleNames!.add(declared));
          }
        }

        return moduleNames.has(name) ? name : `${statement.start}\0${name}`;
      });
    statementScopes.set(statement, scope);
    return scope;
  };

  // A free name of a function can be local to the block or loop around it.
  const callableScopes = new Map<Node, Scope>();
  const callableScope = (callable: Node): Scope => {
    const unit = loadTime.unitOf(callable);
    let scope = callableScopes.get(unit);
    if (!scope) {
      const freeNames = loadTime.freeNamesOf(unit);
      const outer = statementScope(
        program.body.find(({ end }) => unit.end <= end)!
      );
      scope = (name) =>
        freeNames.has(name) ? outer(name) : `${unit.start}\0${name}`;
      callableScopes.set(unit, scope);
    }

    return scope;
  };

  const getDeclaredCallables = (callee: Node): readonly Node[] =>
    callee.type === 'Identifier'
      ? loadTime.named.get(callee.name) ?? []
      : [callee];

  const mayChangeArguments = (call: CallNode): boolean => {
    const callee = unwrapAliasExpression(call.callee);
    // Of a function declared here, its own code says what it does.
    const declared = getDeclaredCallables(callee);
    return !(
      (declared.length > 0 && declared.every(isOxcFunctionLike)) ||
      getBuiltInTarget(call) ||
      (callee.type === 'MemberExpression' &&
        callee.object.type === 'Identifier' &&
        ['Object', 'console'].includes(callee.object.name))
    );
  };

  const scan = (root: Node, scope: Scope): void => {
    const share = (value: Node) => collectSharedObjects(value, scope);
    const change = (value: Node, node: Node): void =>
      share(value).forEach((item) => {
        if (isReached(0, item)) {
          writes.push({ depth: item.shift, name: item.name, node });
        }
      });
    const write = (target: Node, node: Node): void => {
      const leaves: OxcAssignmentTargetLeaf[] = [];
      appendOxcAssignmentTargetLeaves(target, leaves);
      leaves.forEach((leaf) => {
        if (leaf.type === 'MemberExpression') {
          change(leaf.object, node);
        } else {
          writes.push({ depth: REBOUND, name: scope(leaf.name), node });
        }
      });
    };

    const linkParameters = (callable: Node, args: SharedObject[][]): void => {
      if (isOxcFunctionLike(callable)) {
        callable.params.forEach((param, index) =>
          link(
            param,
            param.type === 'RestElement'
              ? args.slice(index).flat()
              : args[index] ?? [],
            callableScope(callable)
          )
        );
      }
    };
    const visitCall = (call: CallNode): void => {
      const target = getBuiltInTarget(call);
      if (target) {
        change(target, call);
      }

      const callee = unwrapAliasExpression(call.callee);
      const method = staticMethodName(callee);
      if (callee.type === 'MemberExpression' && method) {
        // An array method calls back with an element, `reduce` with it second.
        const element = throughMember(share(callee.object));
        const args = method.startsWith('reduce') ? [[], element] : [element];
        call.arguments.forEach((callback) => linkParameters(callback, args));
      } else {
        getDeclaredCallables(callee).forEach((callable) =>
          linkParameters(callable, call.arguments.map(share))
        );
      }
    };

    forEachModuleExecutedNode(root, (node) => {
      if (node.type === 'VariableDeclarator' && node.init) {
        link(node.id, share(node.init), scope);
      } else if (node.type === 'AssignmentExpression') {
        write(node.left, node);
        link(unwrapAliasExpression(node.left), share(node.right), scope);
      } else if (
        node.type === 'UpdateExpression' ||
        (node.type === 'UnaryExpression' && node.operator === 'delete')
      ) {
        write(node.argument, node);
      } else if (
        node.type === 'ForOfStatement' ||
        node.type === 'ForInStatement'
      ) {
        let target: Node | undefined = node.left;
        if (target.type === 'VariableDeclaration') {
          target = target.declarations[0]?.id;
        } else {
          write(target, node);
        }
        if (target && node.type === 'ForOfStatement') {
          link(
            unwrapAliasExpression(target),
            throughMember(share(node.right)),
            scope
          );
        }
      } else if (node.type === 'CallExpression') {
        visitCall(node);
      } else if (node.type === 'ExpressionStatement') {
        const call = getEffectCall(node.expression);
        if (call && mayChangeArguments(call)) {
          call.arguments.map(unwrapAliasExpression).forEach((argument) => {
            if (argument.type === 'Identifier') {
              const name = scope(argument.name);
              passes.push({ depth: Infinity, name, node: call });
            }
          });
        }
      }
    });
  };

  program.body.forEach((statement) =>
    scan(statement, statementScope(statement))
  );
  loadTime.callables.forEach((callable) => {
    if (isOxcFunctionLike(callable) && callable.body) {
      scan(callable.body, callableScope(callable));
    }
  });

  const found = new Map<string, FoundChange>();
  // First, because a new value matters for a primitive as well.
  writes.forEach(({ depth, name, node }) => {
    if (depth === REBOUND && !found.has(name)) {
      found.set(name, { node, rebound: true });
    }
  });
  const reached = new Map<string, number>();
  // Taken from the end: the writes in the order of the file, then the calls,
  // which reach less.
  const pending = [...passes.reverse(), ...writes.reverse()];
  while (pending.length > 0) {
    const { depth, name, node } = pending.pop()!;
    if (depth > (reached.get(name) ?? -Infinity)) {
      reached.set(name, depth);
      if (!found.has(name)) {
        found.set(name, { node, rebound: false });
      }
      aliases.get(name)?.forEach((alias) => {
        if (isReached(depth, alias)) {
          pending.push({
            depth:
              depth === Infinity
                ? depth
                : Math.min(depth + alias.shift, MAX_DEPTH),
            name: alias.name,
            node,
          });
        }
      });
    }
  }

  return found;
};

const cache = new WeakMap<Program, ReadonlyMap<string, FoundChange>>();

/**
 * Finds what the module, while it loads, changes through another name (an
 * alias, an element of a list, a parameter), in a block or a loop, or in the
 * initializer of another variable. A call that gives a value, such as
 * `const vars = toVars(theme)`, counts only for `Object.assign` and the like,
 * and for a function that is declared here and changes its parameter: other
 * such calls usually only read.
 */
export const getAliasedChanges = (
  program: Program
): ReadonlyMap<string, FoundChange> => {
  const cached = cache.get(program);
  if (cached) {
    return cached;
  }

  const changes = findAliasedChanges(program);
  cache.set(program, changes);
  return changes;
};
