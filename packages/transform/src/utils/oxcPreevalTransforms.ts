/* eslint-disable no-restricted-syntax,no-continue */

import type {
  CallExpression,
  Expression,
  ImportExpression,
  MemberExpression,
  Node,
  Program,
  VariableDeclarator,
} from 'oxc-parser';

import type { CodeRemoverOptions } from '@wyw-in-js/shared';
import {
  unwrapExpression,
  getMemberPropertyName,
  isStringLikeExpression,
  dynamicImportArgumentCode,
} from './oxcPreevalSyntax';

import { collectOxcExportsAndImports } from './collectOxcExportsAndImports';
import { EventEmitter } from './EventEmitter';
import { getOxcNodeChildren, walkOxc } from './oxc/ast';
import {
  createOxcBindingScope,
  declareOxcBindings,
  resolveOxcBinding,
  type OxcBinding,
  type OxcBindingScope,
} from './oxc/declarations';
import {
  isOxcBindingPosition,
  visitOxcLexicalScopes,
} from './oxc/lexicalScopes';
import { unwrapOxcRuntimeExpression } from './oxc/runtimeSemantics';
import {
  applyOxcEdits,
  createOxcFileEdits,
  type OxcEdit,
} from './oxc/fileEdits';
import {
  isControlStatement,
  removeEmptyControlStatements,
  removeOwner,
  type ControlStatement,
} from './oxcDangerousCodeOwners';
import { evaluateOxcRequireSpecifiers } from './oxcRequireSpecifiers';
import { parseOxcProgramCached } from './parseOxc';

type AnyNode = Node & Record<string, unknown>;

export type DangerousCodeEdit = OxcEdit & {
  kind?: 'component';
};

type ImportBinding = {
  imported: string | 'default' | '*';
  local: string;
  source: string;
};

type OxcFunctionLikeNode = Node & {
  async: boolean;
  body: Node;
  id?: { name: string } | null;
  type:
    | 'ArrowFunctionExpression'
    | 'FunctionDeclaration'
    | 'FunctionExpression';
};

const ssrCheckFields = new Set([
  'document',
  'location',
  'navigator',
  'sessionStorage',
  'localStorage',
  'window',
]);

const forbiddenGlobals = new Set([
  ...ssrCheckFields,
  '$RefreshReg$',
  '$RefreshSig$',
  'XMLHttpRequest',
  'clearImmediate',
  'clearInterval',
  'clearTimeout',
  'fetch',
  'navigator',
  'setImmediate',
  'setInterval',
  'setTimeout',
]);

const alwaysForbiddenIdentifiers = new Set(['$RefreshReg$', '$RefreshSig$']);
const promiseCallbackMethods = new Set(['then', 'catch', 'finally']);
const jsxRuntimeSources = new Set([
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
]);
const defaultPlaceholder = '...';
const defaultReactComponentTypes = [
  'ExoticComponent',
  'FC',
  'ForwardRefExoticComponent',
  'FunctionComponent',
  'LazyExoticComponent',
  'MemoExoticComponent',
  'NamedExoticComponent',
];
const defaultReactHocs = ['forwardRef', 'memo'];
const generatedProcessorHelperNameRe = /^_exp\d*$/;
const requireCallRe = /\brequire\s*\(/;
const windowTokenRe = /\bwindow\b/;
const importMetaEnvRe = /\bimport\s*\.\s*meta\s*\.\s*env\b/;

const isFileLikeRequireSpecifier = (value: string): boolean =>
  value.startsWith('.') || value.startsWith('/') || value.startsWith('file:');

const isNode = (value: unknown): value is Node =>
  !!value &&
  typeof value === 'object' &&
  'type' in value &&
  typeof (value as { type?: unknown }).type === 'string';

// Reuses the per-node.type visitor-key cache in utils/oxc/ast.ts. This file's
// getChildren shape historically diverged from the canonical one (a smaller
// metadata-key skip set), but the produced children list is identical in
// practice because oxc-parser nodes don't carry the extra metadata fields.
const getChildren = getOxcNodeChildren;

const parseOxc = (code: string, filename: string): Program => {
  return parseOxcProgramCached(filename, code, 'unambiguous');
};

const isLiteralRequireArg = (node: Expression): boolean => {
  const expression = unwrapExpression(node);

  if (expression.type === 'Literal' && typeof expression.value === 'string') {
    return true;
  }

  if (
    expression.type === 'TemplateLiteral' &&
    expression.expressions.length === 0
  ) {
    return true;
  }

  return false;
};

const isIdentifierNamed = (value: unknown, name: string): boolean =>
  isNode(value) && value.type === 'Identifier' && value.name === name;

const isImportMeta = (node: unknown): boolean => {
  if (!isNode(node) || node.type !== 'MetaProperty') {
    return false;
  }

  const metaProperty = node as AnyNode;
  return (
    isIdentifierNamed(metaProperty.meta, 'import') &&
    isIdentifierNamed(metaProperty.property, 'meta')
  );
};

const isImportMetaEnv = (node: Node): boolean => {
  if (node.type !== 'MemberExpression') {
    return false;
  }

  if (node.computed || !isIdentifierNamed(node.property, 'env')) {
    return false;
  }

  return isImportMeta(node.object);
};

export const replaceImportMetaEnvWithOxc = (
  code: string,
  filename: string
): string => {
  if (!importMetaEnvRe.test(code)) {
    return code;
  }

  const edits = createOxcFileEdits(code);

  walkOxc(parseOxc(code, filename), (node) => {
    if (isImportMetaEnv(node)) {
      edits.replace(node.start, node.end, '__wyw_import_meta_env');
    }
  });

  return edits.apply();
};

type CombinedSyntaxRewriteOptions = {
  addRequireFallback: boolean;
  eventEmitter?: EventEmitter;
  rewriteDynamicImports: boolean;
};

function collectDynamicImportAndRequireFallbackReplacements(
  code: string,
  filename: string,
  options: CombinedSyntaxRewriteOptions
): OxcEdit[] {
  const eventEmitter = options.eventEmitter ?? EventEmitter.dummy;
  const dynamicImportCandidates: ImportExpression[] = [];
  let requireFallbackCandidates: CallExpression[] = [];

  const program = eventEmitter.perf(
    'transform:preeval:dynamicImportRequireFallback:scan',
    () => {
      const parsed = parseOxc(code, filename);
      const requireCalls: Array<[CallExpression, OxcBindingScope]> = [];
      visitOxcLexicalScopes(
        parsed,
        null,
        createOxcBindingScope,
        (node, scope, _parent, ancestors, runtime) => {
          if (
            options.rewriteDynamicImports &&
            node.type === 'ImportExpression'
          ) {
            dynamicImportCandidates.push(node as ImportExpression);
          }

          if (!options.addRequireFallback) {
            return;
          }

          declareOxcBindings(node, scope, runtime, ancestors);
          if (node.type !== 'CallExpression') {
            return;
          }

          const call = node as CallExpression;
          const [firstArg] = call.arguments;
          if (
            call.callee.type === 'Identifier' &&
            call.callee.name === 'require' &&
            call.arguments.length === 1 &&
            firstArg &&
            firstArg.type !== 'SpreadElement' &&
            !isLiteralRequireArg(firstArg)
          ) {
            requireCalls.push([call, scope]);
          }
        }
      );
      // Every declaration is known only after the walk: a local `require`
      // may be hoisted from below the call.
      requireFallbackCandidates = requireCalls
        .filter(([, scope]) => resolveOxcBinding(scope, 'require') === null)
        .map(([call]) => call);
      return parsed;
    }
  );

  const replacements: OxcEdit[] = [];

  eventEmitter.perf('transform:preeval:dynamicImport', () => {
    dynamicImportCandidates.forEach((importExpression) => {
      const argument = importExpression.source;
      const nextArgument = isStringLikeExpression(argument)
        ? unwrapExpression(argument)
        : argument;

      replacements.push({
        end: importExpression.end,
        start: importExpression.start,
        value: `__wyw_dynamic_import(${dynamicImportArgumentCode(
          code,
          nextArgument
        )})`,
      });
    });
  });

  eventEmitter.perf('transform:preeval:requireFallback', () => {
    if (requireFallbackCandidates.length === 0) {
      return;
    }

    const specifiers = evaluateOxcRequireSpecifiers(
      program,
      requireFallbackCandidates
    );
    requireFallbackCandidates.forEach((call) => {
      const [firstArg] = call.arguments;
      if (!firstArg || firstArg.type === 'SpreadElement') {
        return;
      }

      const staticValue = specifiers.get(call);
      if (
        staticValue !== undefined &&
        isFileLikeRequireSpecifier(staticValue)
      ) {
        replacements.push({
          end: firstArg.end,
          start: firstArg.start,
          value: JSON.stringify(staticValue),
        });
        return;
      }

      replacements.push({
        end: firstArg.end,
        start: firstArg.end,
        value: ', true',
      });
    });
  });

  return replacements;
}

export const rewriteDynamicImportsWithOxc = (
  code: string,
  filename: string
): string => {
  const replacements = collectDynamicImportAndRequireFallbackReplacements(
    code,
    filename,
    {
      addRequireFallback: false,
      rewriteDynamicImports: true,
    }
  );

  return applyOxcEdits(code, replacements);
};

export const addRequireFallbackWithOxc = (
  code: string,
  filename: string
): string => {
  const replacements = collectDynamicImportAndRequireFallbackReplacements(
    code,
    filename,
    {
      addRequireFallback: true,
      rewriteDynamicImports: false,
    }
  );

  return applyOxcEdits(code, replacements);
};

export const rewriteDynamicImportsAndAddRequireFallbackWithOxc = (
  code: string,
  filename: string,
  options: CombinedSyntaxRewriteOptions
): string => {
  const replacements = collectDynamicImportAndRequireFallbackReplacements(
    code,
    filename,
    options
  );

  return applyOxcEdits(code, replacements);
};

// Preeval also leaves the imported name of an import specifier and both
// names of an export specifier alone.
const isBindingPosition = (node: Node, parent: Node | null): boolean =>
  !!parent &&
  ((parent.type === 'ImportSpecifier' && parent.imported === node) ||
    (parent.type === 'ExportSpecifier' &&
      (parent.local === node || parent.exported === node)) ||
    isOxcBindingPosition(node, parent));

const isPropertyOnlyIdentifier = (node: Node, parent: Node | null): boolean => {
  if (!parent) {
    return false;
  }

  if (
    parent.type === 'MemberExpression' &&
    !parent.computed &&
    parent.property === node
  ) {
    return true;
  }

  if (
    (parent.type === 'Property' ||
      parent.type === 'MethodDefinition' ||
      parent.type === 'PropertyDefinition') &&
    !parent.computed &&
    parent.key === node
  ) {
    return true;
  }

  return false;
};

const isInsideTypeof = (ancestors: Node[]): boolean =>
  ancestors.some(
    (ancestor) =>
      ancestor.type === 'UnaryExpression' && ancestor.operator === 'typeof'
  );

const isInsideImportDeclaration = (ancestors: Node[]): boolean =>
  ancestors.some((ancestor) => ancestor.type === 'ImportDeclaration');

function findLastAncestor<T extends Node>(
  ancestors: Node[],
  predicate: (ancestor: Node) => ancestor is T
): T | null;
function findLastAncestor(
  ancestors: Node[],
  predicate: (ancestor: Node) => boolean
): Node | null;
function findLastAncestor(
  ancestors: Node[],
  predicate: (ancestor: Node) => boolean
): Node | null {
  for (let idx = ancestors.length - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];
    if (predicate(ancestor)) {
      return ancestor;
    }
  }

  return null;
}

type ExportedBindingProtection = {
  start: number;
  end: number;
  value: string;
};

const collectExportedLocalNames = (program: Program): Set<string> => {
  const names = new Set<string>();
  for (const stmt of program.body) {
    if (
      stmt.type === 'ExportDefaultDeclaration' &&
      stmt.declaration.type === 'Identifier'
    ) {
      names.add(stmt.declaration.name);
      continue;
    }

    if (
      stmt.type !== 'ExportNamedDeclaration' ||
      stmt.declaration ||
      stmt.source
    ) {
      continue;
    }
    for (const spec of stmt.specifiers) {
      if (spec.type === 'ExportSpecifier' && spec.local.type === 'Identifier') {
        names.add(spec.local.name);
      }
    }
  }
  return names;
};

// When an offending identifier sits inside the value of a top-level export,
// removing the surrounding declaration would strip the export binding too.
// ESM linker then fails on consumers' `import { name } from '...'` because the
// named export no longer exists. To keep the binding alive, replace just the
// value (declarator init or default-export expression) with `undefined`.
const findExportedBindingProtection = (
  node: Node,
  ancestors: Node[],
  exportedLocalNames: Set<string>
): ExportedBindingProtection | null => {
  for (let idx = ancestors.length - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];

    // The initializer of a TS enum member is replaced on its own.
    if (ancestor.type === 'TSEnumMember') {
      return null;
    }

    if (ancestor.type === 'ExportDefaultDeclaration') {
      const decl = ancestor.declaration;
      if (decl && decl !== node && 'start' in decl && 'end' in decl) {
        return { start: decl.start, end: decl.end, value: 'undefined' };
      }
      return null;
    }

    if (ancestor.type !== 'VariableDeclarator') {
      continue;
    }

    if (ancestor.id.type !== 'Identifier' || !ancestor.init) {
      return null;
    }

    const varDecl = ancestors[idx - 1];
    const wrapper = ancestors[idx - 2] ?? null;

    if (varDecl?.type !== 'VariableDeclaration') {
      return null;
    }

    const isDirectExport =
      wrapper?.type === 'ExportNamedDeclaration' &&
      wrapper.declaration === varDecl;
    const isTopLevelDeclaration =
      wrapper === null || wrapper?.type === 'Program';
    const isDetachedExport =
      isTopLevelDeclaration && exportedLocalNames.has(ancestor.id.name);

    if (!isDirectExport && !isDetachedExport) {
      return null;
    }

    return {
      start: ancestor.init.start,
      end: ancestor.init.end,
      value: 'undefined',
    };
  }

  return null;
};

const findPromiseCallbackOwner = (ancestors: Node[]): Node | null => {
  for (let idx = ancestors.length - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];
    if (
      ancestor.type === 'NewExpression' &&
      ancestor.callee.type === 'Identifier' &&
      ancestor.callee.name === 'Promise'
    ) {
      return ancestor;
    }

    if (
      ancestor.type === 'CallExpression' &&
      ancestor.callee.type === 'MemberExpression' &&
      promiseCallbackMethods.has(getMemberPropertyName(ancestor.callee) ?? '')
    ) {
      return ancestor;
    }
  }

  return null;
};

const containsForbiddenIdentifier = (
  node: Node,
  isIgnoredNode: (node: Node) => boolean,
  cache: WeakMap<Node, boolean>
): boolean => {
  const cached = cache.get(node);
  if (cached !== undefined) {
    return cached;
  }

  if (isIgnoredNode(node)) {
    cache.set(node, false);
    return false;
  }

  if (node.type === 'Identifier' && alwaysForbiddenIdentifiers.has(node.name)) {
    cache.set(node, true);
    return true;
  }

  const found = getChildren(node).some((child) =>
    containsForbiddenIdentifier(child, isIgnoredNode, cache)
  );
  cache.set(node, found);
  return found;
};

type IdentifierNode = Extract<Node, { type: 'Identifier' }>;

/** A reference inside the initializer of a variable. */
type InitReference = { binding: OxcBinding | null; name: string };

/** A variable whose initializer may make it dangerous to evaluate. */
type DerivedBindingCandidate = {
  binding: OxcBinding;
  init: Expression;
  references: readonly InitReference[];
};

type OpenInit = {
  declarator: VariableDeclarator & { init: Expression };
  depth: number;
  references: IdentifierNode[];
};

type PreevalBindings = {
  bindingOf: (identifier: Node) => OxcBinding | null;
  candidates: DerivedBindingCandidate[];
  windowScopedNames: Set<string>;
};

const isFunctionLikeNode = (node: Node): node is OxcFunctionLikeNode =>
  node.type === 'FunctionDeclaration' ||
  node.type === 'FunctionExpression' ||
  node.type === 'ArrowFunctionExpression';

const isImmediatelyInvokedFunction = (
  fnNode: Node,
  ancestors: Node[],
  fnIndex: number
): boolean => {
  // Walk past any ParenthesizedExpression / SequenceExpression wrappers that
  // sit between the function and its enclosing CallExpression. oxc-parser
  // preserves ParenthesizedExpression nodes, so `(() => {...})()` shows up
  // as CallExpression -> ParenthesizedExpression -> ArrowFunctionExpression.
  let child: Node = fnNode;
  for (let idx = fnIndex - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];
    if (
      ancestor.type === 'ParenthesizedExpression' &&
      'expression' in ancestor &&
      ancestor.expression === child
    ) {
      child = ancestor;
      continue;
    }
    if (
      ancestor.type === 'SequenceExpression' &&
      Array.isArray(ancestor.expressions) &&
      ancestor.expressions[ancestor.expressions.length - 1] === child
    ) {
      child = ancestor;
      continue;
    }
    return ancestor.type === 'CallExpression' && ancestor.callee === child;
  }
  return false;
};

// A reference is "deferred" when it lives inside a function body that is
// not immediately invoked. Module preeval reads exports without calling
// them, so deferred references never run and must not be sanitized — that
// would silently drop the binding (or remove the entire export) and break
// importers that expect the function to be callable.
const isInDeferredFunctionScope = (ancestors: Node[]): boolean => {
  for (let idx = ancestors.length - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];
    if (!isFunctionLikeNode(ancestor)) {
      continue;
    }
    if (!isImmediatelyInvokedFunction(ancestor, ancestors, idx)) {
      return true;
    }
  }
  return false;
};

// The initializers around a `typeof`, or around a TS enum member whose
// initializer the removal replaces, do not read the reference inside it.
const findReferenceBoundary = (ancestors: Node[], from: number): number => {
  for (let idx = ancestors.length - 1; idx >= from; idx -= 1) {
    const ancestor = ancestors[idx];
    if (
      (ancestor.type === 'UnaryExpression' && ancestor.operator === 'typeof') ||
      (ancestor.type === 'TSEnumMember' &&
        !isInDeferredFunctionScope(ancestors))
    ) {
      return idx;
    }
  }

  return -1;
};

/**
 * One walk that declares every binding of the program and records what the
 * removal reads later: the scope of each identifier, the `window.<name>`
 * members, and the references inside each variable initializer, with the
 * filters of a reference read (not ignored, not a type, not under `typeof`
 * inside the initializer, not a property name or a binding position).
 * Bindings are resolved after the walk, when every declaration is known.
 */
const collectPreevalBindings = (
  program: Program,
  isIgnoredNode: (node: Node) => boolean,
  collectWindowMembers: boolean
): PreevalBindings => {
  const identifierScopes = new Map<Node, OxcBindingScope>();
  const windowMembers: MemberExpression[] = [];
  const inits: OpenInit[] = [];
  const openInits: OpenInit[] = [];

  visitOxcLexicalScopes(
    program,
    null,
    createOxcBindingScope,
    (node, scope, parent, ancestors, runtime) => {
      declareOxcBindings(node, scope, runtime, ancestors);

      while (
        openInits.length > 0 &&
        ancestors[openInits[openInits.length - 1].depth] !==
          openInits[openInits.length - 1].declarator.init
      ) {
        openInits.pop();
      }

      if (
        parent?.type === 'VariableDeclarator' &&
        parent.init === node &&
        parent.id.type === 'Identifier'
      ) {
        const init: OpenInit = {
          declarator: parent as OpenInit['declarator'],
          depth: ancestors.length,
          references: [],
        };
        inits.push(init);
        openInits.push(init);
      }

      if (node.type === 'Identifier') {
        identifierScopes.set(node, scope);
        if (
          openInits.length > 0 &&
          runtime &&
          !isIgnoredNode(node) &&
          !isPropertyOnlyIdentifier(node, parent) &&
          !isBindingPosition(node, parent)
        ) {
          const boundary = findReferenceBoundary(ancestors, openInits[0].depth);
          openInits.forEach((init) => {
            if (boundary < init.depth) {
              init.references.push(node);
            }
          });
        }
        return;
      }

      if (
        collectWindowMembers &&
        node.type === 'MemberExpression' &&
        !isIgnoredNode(node)
      ) {
        windowMembers.push(node);
      }
    }
  );

  const bindingOf = (identifier: Node): OxcBinding | null => {
    const scope = identifierScopes.get(identifier);
    return scope && identifier.type === 'Identifier'
      ? resolveOxcBinding(scope, identifier.name)
      : null;
  };

  const windowScopedNames = new Set<string>();
  windowMembers.forEach((member) => {
    const object = unwrapOxcRuntimeExpression(member.object, false);
    const propertyName = getMemberPropertyName(member);
    if (
      object.type === 'Identifier' &&
      object.name === 'window' &&
      bindingOf(object) === null &&
      propertyName
    ) {
      windowScopedNames.add(propertyName);
    }
  });

  const candidates: DerivedBindingCandidate[] = [];
  inits.forEach(({ declarator, references }) => {
    const binding = bindingOf(declarator.id);
    if (binding) {
      candidates.push({
        binding,
        init: declarator.init,
        references: references.map((reference) => ({
          binding: bindingOf(reference),
          name: reference.name,
        })),
      });
    }
  });

  return { bindingOf, candidates, windowScopedNames };
};

/**
 * Variables whose initializers read a dangerous name, directly or through
 * another such variable, keyed by binding identity. The references were
 * resolved once, so the fixed point never walks the program again.
 */
const collectDerivedForbiddenBindings = (
  { candidates, windowScopedNames }: PreevalBindings,
  isIgnoredNode: (node: Node) => boolean
): Set<OxcBinding> => {
  const derived = new Set<OxcBinding>();
  // Parser-cached nodes can be shared between calls, but ignored spans differ.
  // Keep these immutable subtree results local to this removal plan.
  const forbiddenIdentifierCache = new WeakMap<Node, boolean>();
  const isForbiddenReference = ({ binding, name }: InitReference): boolean =>
    alwaysForbiddenIdentifiers.has(name) ||
    (binding === null
      ? forbiddenGlobals.has(name) || windowScopedNames.has(name)
      : derived.has(binding));

  let found = true;
  while (found) {
    found = false;
    for (const { binding, init, references } of candidates) {
      if (
        !derived.has(binding) &&
        (containsForbiddenIdentifier(
          init,
          isIgnoredNode,
          forbiddenIdentifierCache
        ) ||
          references.some(isForbiddenReference))
      ) {
        derived.add(binding);
        found = true;
      }
    }
  }

  return derived;
};

const nameFromModuleExport = (node: Node): string | null => {
  if (node.type === 'Identifier') {
    return node.name;
  }

  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }

  return null;
};

const collectImportBindings = (
  code: string,
  filename: string,
  program: Program
): ImportBinding[] => {
  const bindings = new Map<string, ImportBinding>();
  const addBinding = (binding: ImportBinding): void => {
    bindings.set(
      `${binding.local}\0${binding.source}\0${binding.imported}`,
      binding
    );
  };

  program.body.forEach((statement) => {
    if (statement.type !== 'ImportDeclaration') {
      return;
    }

    const source = statement.source.value;
    statement.specifiers.forEach((specifier) => {
      if (specifier.type === 'ImportDefaultSpecifier') {
        addBinding({
          imported: 'default',
          local: specifier.local.name,
          source,
        });
        return;
      }

      if (specifier.type === 'ImportNamespaceSpecifier') {
        addBinding({
          imported: '*',
          local: specifier.local.name,
          source,
        });
        return;
      }

      const imported = nameFromModuleExport(specifier.imported);
      if (!imported) {
        return;
      }

      addBinding({
        imported,
        local: specifier.local.name,
        source,
      });
    });
  });

  if (!requireCallRe.test(code)) {
    return [...bindings.values()];
  }

  collectOxcExportsAndImports(code, filename).imports.forEach((item) => {
    if (item.imported === 'side-effect') {
      return;
    }

    addBinding({
      imported: item.imported,
      local: item.local.code,
      source: item.source,
    });

    if (item.local.name && item.local.name !== item.local.code) {
      addBinding({
        imported: item.imported,
        local: item.local.name,
        source: item.source,
      });
    }
  });

  return [...bindings.values()];
};

const getImportBinding = (
  imports: ImportBinding[],
  local: string
): ImportBinding | undefined => imports.find((item) => item.local === local);

function unwrapSequenceCallee(node: Expression): Expression {
  if (
    node.type === 'SequenceExpression' &&
    node.expressions.length === 2 &&
    node.expressions[0]?.type === 'Literal' &&
    node.expressions[0].value === 0
  ) {
    return node.expressions[1] as Expression;
  }

  return node;
}

const getExpressionImportKey = (node: Expression): string | null => {
  const expression = unwrapSequenceCallee(node);

  if (expression.type === 'Identifier') {
    return expression.name;
  }

  if (expression.type !== 'MemberExpression') {
    return null;
  }

  if (expression.object.type !== 'Identifier') {
    return null;
  }

  const propertyName = getMemberPropertyName(expression);
  return propertyName ? `${expression.object.name}.${propertyName}` : null;
};

const isHookOrCreateElement = (name: string): boolean =>
  name === 'createElement' || /use[A-Z]/.test(name);

const getInnermostCallee = (call: CallExpression): Expression => {
  let callee = unwrapSequenceCallee(call.callee);
  while (callee.type === 'CallExpression') {
    callee = unwrapSequenceCallee(callee.callee);
  }

  return callee;
};

const getImportForExpression = (
  node: Expression,
  imports: ImportBinding[]
): [source: string, imported: string] | undefined => {
  const expression = unwrapSequenceCallee(node);
  const directMatchKey = getExpressionImportKey(expression);
  if (directMatchKey) {
    const directMatch = getImportBinding(imports, directMatchKey);
    if (directMatch) {
      return [directMatch.source, directMatch.imported];
    }
  }

  if (expression.type === 'Identifier') {
    const matched = getImportBinding(imports, expression.name);
    return matched ? [matched.source, matched.imported] : undefined;
  }

  if (expression.type !== 'MemberExpression') {
    return undefined;
  }

  if (expression.object.type !== 'Identifier') {
    return undefined;
  }

  const propertyName = getMemberPropertyName(expression);
  if (!propertyName) {
    return undefined;
  }

  const objectImport = getImportBinding(imports, expression.object.name);
  if (!objectImport) {
    return undefined;
  }

  if (
    objectImport.imported === 'default' ||
    objectImport.imported === '*' ||
    objectImport.source === 'react'
  ) {
    return [objectImport.source, propertyName];
  }

  return undefined;
};

const isReactRuntimeCall = (
  call: CallExpression,
  imports: ImportBinding[]
): boolean => {
  const callee = unwrapSequenceCallee(call.callee);
  const matched = getImportForExpression(callee, imports);
  if (!matched) {
    return false;
  }

  const [source, imported] = matched;
  if (jsxRuntimeSources.has(source)) {
    return true;
  }

  return source === 'react' && isHookOrCreateElement(imported);
};

const isHocCall = (
  call: CallExpression,
  hocs: Record<string, string[]>,
  imports: ImportBinding[]
): boolean => {
  const matched = getImportForExpression(getInnermostCallee(call), imports);
  return !!matched && hocs[matched[0]]?.includes(matched[1]);
};

const isInsideHocCall = (
  ancestors: Node[],
  hocs: Record<string, string[]>,
  imports: ImportBinding[]
): boolean =>
  ancestors.some(
    (ancestor): ancestor is CallExpression =>
      ancestor.type === 'CallExpression' && isHocCall(ancestor, hocs, imports)
  );

const getComponentTypes = (
  options?: CodeRemoverOptions
): Record<string, string[]> => {
  const componentTypes = {
    ...(options?.componentTypes ?? { react: [defaultPlaceholder] }),
  };
  const reactTypes = componentTypes.react;

  if (Array.isArray(reactTypes) && reactTypes.includes(defaultPlaceholder)) {
    const idx = reactTypes.indexOf(defaultPlaceholder);
    componentTypes.react = [...reactTypes];
    componentTypes.react.splice(idx, 1, ...defaultReactComponentTypes);
  }

  return componentTypes;
};

const getHocs = (options?: CodeRemoverOptions): Record<string, string[]> => {
  const hocs = {
    ...(options?.hocs ?? {}),
  };
  const reactHocs = new Set([...defaultReactHocs, ...(hocs.react ?? [])]);

  hocs.react = [...reactHocs];
  return hocs;
};

const getTypeImport = (
  node: Node,
  imports: ImportBinding[]
): [source: string, imported: string] | undefined => {
  if (node.type === 'Identifier') {
    const matched = getImportBinding(imports, node.name);
    return matched ? [matched.source, matched.imported] : undefined;
  }

  if (node.type !== 'TSQualifiedName') {
    return undefined;
  }

  if (node.left.type !== 'Identifier') {
    return undefined;
  }

  const matched = getImportBinding(imports, node.left.name);
  return matched ? [matched.source, node.right.name] : undefined;
};

const isComponentTypeMatch = (
  id: Node,
  componentTypes: Record<string, string[]>,
  imports: ImportBinding[]
): boolean => {
  if (id.type !== 'Identifier') {
    return false;
  }

  const annotation = id.typeAnnotation;
  if (
    !annotation ||
    annotation.type !== 'TSTypeAnnotation' ||
    annotation.typeAnnotation.type !== 'TSTypeReference'
  ) {
    return false;
  }

  const matched = getTypeImport(annotation.typeAnnotation.typeName, imports);
  return !!matched && componentTypes[matched[0]]?.includes(matched[1]);
};

const getClassName = (node: Node): string | null =>
  node.type === 'ClassDeclaration' && node.id ? node.id.name : null;

const findFunctionReplacement = (
  ancestors: Node[]
): DangerousCodeEdit | null => {
  const renderMethod = findLastAncestor(
    ancestors,
    (ancestor) =>
      ancestor.type === 'MethodDefinition' &&
      ancestor.key.type === 'Identifier' &&
      ancestor.key.name === 'render'
  );

  if (renderMethod) {
    const classDecl = findLastAncestor(
      ancestors,
      (ancestor) => ancestor.type === 'ClassDeclaration'
    );
    const className = classDecl ? getClassName(classDecl) : null;
    if (classDecl && className) {
      return {
        start: classDecl.start,
        end: classDecl.end,
        kind: 'component',
        value: `function ${className}() { return null; }`,
      };
    }
  }

  const functionNode = findLastAncestor(ancestors, isFunctionLikeNode);

  if (!functionNode) {
    return null;
  }

  if (functionNode.type === 'ArrowFunctionExpression') {
    return {
      start: functionNode.start,
      end: functionNode.end,
      kind: 'component',
      value: `${functionNode.async ? 'async ' : ''}() => { return null; }`,
    };
  }

  if (functionNode.type === 'FunctionDeclaration') {
    return {
      start: functionNode.start,
      end: functionNode.end,
      kind: 'component',
      value: `${functionNode.async ? 'async ' : ''}function ${
        functionNode.id?.name ?? ''
      }() { return null; }`,
    };
  }

  return {
    start: functionNode.body.start,
    end: functionNode.body.end,
    kind: 'component',
    value: '{ return null; }',
  };
};

const normalizeReplacements = (
  replacements: DangerousCodeEdit[]
): DangerousCodeEdit[] => {
  const sorted = [...replacements].sort((a, b) =>
    a.start === b.start ? b.end - a.end : a.start - b.start
  );
  const result: DangerousCodeEdit[] = [];

  sorted.forEach((replacement) => {
    const last = result[result.length - 1];
    if (
      last &&
      replacement.start >= last.start &&
      replacement.end <= last.end
    ) {
      return;
    }

    result.push(replacement);
  });

  return result;
};

export const collectDangerousCodeReplacementsWithOxc = (
  code: string,
  filename: string,
  options?: CodeRemoverOptions,
  planningOptions?: {
    ignoredSpans?: Array<{ end: number; start: number }>;
    preserveImportMetaEnv?: boolean;
  }
): DangerousCodeEdit[] => {
  const replacements: DangerousCodeEdit[] = [];
  const controlStatements: ControlStatement[] = [];
  const ignoredSpans = [...(planningOptions?.ignoredSpans ?? [])]
    .sort((a, b) => a.start - b.start)
    .reduce<Array<{ end: number; start: number }>>((result, span) => {
      const last = result[result.length - 1];
      if (last && span.start <= last.end) {
        last.end = Math.max(last.end, span.end);
      } else {
        result.push({ ...span });
      }

      return result;
    }, []);
  const isIgnoredNode = (node: Node): boolean => {
    let low = 0;
    let high = ignoredSpans.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const span = ignoredSpans[middle]!;
      if (node.start < span.start) {
        high = middle - 1;
      } else if (node.start >= span.end) {
        low = middle + 1;
      } else {
        return node.end <= span.end;
      }
    }

    return false;
  };
  const program = parseOxc(code, filename);
  const imports = collectImportBindings(code, filename, program);
  const componentTypes = getComponentTypes(options);
  const hocs = getHocs(options);
  const hasHocs = Object.keys(hocs).length > 0;
  const bindings = collectPreevalBindings(
    program,
    isIgnoredNode,
    windowTokenRe.test(code)
  );
  const { bindingOf, windowScopedNames } = bindings;
  const derivedForbiddenBindings = collectDerivedForbiddenBindings(
    bindings,
    isIgnoredNode
  );
  const exportedLocalNames = collectExportedLocalNames(program);

  // Bindings come from the walk above, so this walk builds no scopes.
  type NoScope = { parent: NoScope | null };
  const noScope: NoScope = { parent: null };
  visitOxcLexicalScopes(
    program,
    noScope,
    () => noScope,
    (node, _scope, parent, ancestors, runtime) => {
      if (isIgnoredNode(node)) {
        return;
      }

      if (isControlStatement(node)) {
        controlStatements.push({ node, parent });
      }

      if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
        replacements.push(
          findFunctionReplacement(ancestors) ?? {
            start: node.start,
            end: node.end,
            kind: 'component',
            value: 'null',
          }
        );
        return;
      }

      if (node.type === 'CallExpression') {
        if (isReactRuntimeCall(node, imports)) {
          const replacement = findFunctionReplacement(ancestors);
          if (replacement) {
            replacements.push(replacement);
          }

          return;
        }

        if (hasHocs && isHocCall(node, hocs, imports)) {
          replacements.push({
            start: node.start,
            end: node.end,
            kind: 'component',
            value: '() => null',
          });
          return;
        }
      }

      if (
        node.type === 'VariableDeclarator' &&
        node.id.type === 'Identifier' &&
        node.init &&
        isComponentTypeMatch(node.id, componentTypes, imports)
      ) {
        replacements.push({
          start: node.init.start,
          end: node.init.end,
          kind: 'component',
          value: '() => null',
        });
        return;
      }

      const operand =
        node.type === 'UnaryExpression' && node.operator === 'typeof'
          ? unwrapOxcRuntimeExpression(node.argument, false)
          : null;
      const name = operand?.type === 'Identifier' ? operand.name : null;
      if (
        operand &&
        name &&
        ssrCheckFields.has(name) &&
        bindingOf(operand) === null
      ) {
        replacements.push({
          start: node.start,
          end: node.end,
          value: '"undefined"',
        });
        return;
      }

      if (isImportMeta(node)) {
        if (
          planningOptions?.preserveImportMetaEnv &&
          ancestors.some((ancestor) => isImportMetaEnv(ancestor))
        ) {
          return;
        }

        replacements.push(removeOwner(node, ancestors));
        return;
      }

      if (
        node.type !== 'Identifier' ||
        !runtime ||
        isInsideTypeof(ancestors) ||
        isInsideImportDeclaration(ancestors)
      ) {
        return;
      }

      if (isPropertyOnlyIdentifier(node, parent)) {
        return;
      }

      const isAlwaysForbidden = alwaysForbiddenIdentifiers.has(node.name);
      const binding = bindingOf(node);
      const isDerivedForbidden =
        binding !== null && derivedForbiddenBindings.has(binding);
      const isWindowScoped = windowScopedNames.has(node.name) && !binding;
      const isForbiddenGlobal = forbiddenGlobals.has(node.name) && !binding;

      if (
        !isAlwaysForbidden &&
        !isDerivedForbidden &&
        !isWindowScoped &&
        !isForbiddenGlobal
      ) {
        return;
      }

      if (!isAlwaysForbidden && isInDeferredFunctionScope(ancestors)) {
        return;
      }

      if (hasHocs && isInsideHocCall(ancestors, hocs, imports)) {
        return;
      }

      if (isBindingPosition(node, parent) && !isAlwaysForbidden) {
        return;
      }

      if (
        parent?.type === 'ExportDefaultDeclaration' &&
        parent.declaration === node
      ) {
        return;
      }

      if (generatedProcessorHelperNameRe.test(node.name) && binding) {
        return;
      }

      const generatedHelperDeclarator = findLastAncestor(
        ancestors,
        (ancestor) =>
          ancestor.type === 'VariableDeclarator' &&
          ancestor.id.type === 'Identifier' &&
          generatedProcessorHelperNameRe.test(ancestor.id.name)
      );
      if (generatedHelperDeclarator) {
        return;
      }

      if (parent?.type === 'Property' && parent.value === node && binding) {
        return;
      }

      if (parent?.type === 'Property' && parent.value === node) {
        replacements.push({
          start: node.start,
          end: node.end,
          value: parent.shorthand ? `${node.name}: undefined` : 'undefined',
        });
        return;
      }

      const grandparent = ancestors[ancestors.length - 2] ?? null;
      if (
        parent?.type === 'MemberExpression' &&
        parent.object === node &&
        grandparent?.type === 'SpreadElement' &&
        grandparent.argument === parent
      ) {
        replacements.push({
          start: grandparent.start,
          end: grandparent.end,
          value: '...{}',
        });
        return;
      }

      const exportProtection = findExportedBindingProtection(
        node,
        ancestors,
        exportedLocalNames
      );
      if (exportProtection) {
        replacements.push(exportProtection);
        return;
      }

      const promiseOwner = findPromiseCallbackOwner(ancestors);
      replacements.push(removeOwner(promiseOwner ?? node, ancestors));
    }
  );

  return normalizeReplacements(
    removeEmptyControlStatements(
      normalizeReplacements(replacements),
      controlStatements
    )
  );
};
