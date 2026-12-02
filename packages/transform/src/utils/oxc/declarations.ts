import type { Node, VariableDeclarator } from 'oxc-parser';

import type { OxcLexicalScopeBoundary } from './lexicalScopes';
import { collectOxcPatternIdentifierNames } from './patterns';
import { isOxcFunctionLike } from './runtimeSemantics';

type EnumDeclarationNode = Extract<Node, { type: 'TSEnumDeclaration' }>;
type EnumMemberNode = Extract<Node, { type: 'TSEnumMember' }>;
type VariableDeclarationNode = Extract<Node, { type: 'VariableDeclaration' }>;

export type OxcBindingKind =
  | 'catch-parameter'
  | 'class'
  | 'enum'
  | 'enum-member'
  | 'function'
  | 'import'
  | 'import-equals'
  | 'namespace'
  | 'parameter'
  | VariableDeclarationNode['kind'];

/**
 * One declared name. The object is the identity of the binding: every
 * reference that resolves to it gets this same object.
 */
export type OxcBinding = {
  // Declared with `declare`: it shadows, but it has no value at runtime.
  ambient: boolean;
  declarator: VariableDeclarator | null;
  kind: OxcBindingKind;
  name: string;
  // The same name is declared more than once in its scope (`var`
  // redeclaration, TS declaration merging), so its value is ambiguous.
  redeclared: boolean;
  runtime: boolean;
  scope: OxcBindingScope;
};

export type OxcBindingScope = {
  bindings: Map<string, OxcBinding>;
  functionBoundary: boolean;
  parent: OxcBindingScope | null;
};

type BindingFacts = Pick<OxcBinding, 'ambient' | 'declarator' | 'kind'>;

const valueBinding = (kind: OxcBindingKind): BindingFacts => ({
  ambient: false,
  declarator: null,
  kind,
});

/** A scope factory for `visitOxcLexicalScopes`. */
export const createOxcBindingScope = (
  parent: OxcBindingScope | null,
  boundary: OxcLexicalScopeBoundary
): OxcBindingScope => ({
  bindings: new Map(),
  functionBoundary: boundary.functionBoundary,
  parent,
});

export const nearestOxcFunctionScope = (
  scope: OxcBindingScope
): OxcBindingScope => {
  let current = scope;
  while (!current.functionBoundary && current.parent) {
    current = current.parent;
  }
  return current;
};

/** The binding a name refers to from `scope`, or `null` for a global. */
export const resolveOxcBinding = (
  scope: OxcBindingScope,
  name: string
): OxcBinding | null => {
  let current: OxcBindingScope | null = scope;
  while (current) {
    const binding = current.bindings.get(name);
    if (binding) {
      return binding;
    }

    current = current.parent;
  }

  return null;
};

// ECMA-262 IdentifierName: https://tc39.es/ecma262/#prod-IdentifierName
const identifierNameRe = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

const asIdentifierName = (value: unknown): string | null =>
  typeof value === 'string' && identifierNameRe.test(value) ? value : null;

/**
 * The name under which an enum member is visible to the initializers of the
 * enum: an identifier, or a string or a template without substitutions whose
 * value reads as an identifier (`'a-b'` cannot be read as a bare name).
 */
const getEnumMemberName = (member: EnumMemberNode): string | null => {
  const { id } = member;
  if (id.type === 'Identifier') {
    return id.name;
  }

  if (id.type === 'Literal') {
    return asIdentifierName(id.value);
  }

  if (id.type === 'TemplateLiteral' && id.expressions.length === 0) {
    return asIdentifierName(id.quasis[0]?.value.cooked);
  }

  return null;
};

const unwrapExportedStatement = (statement: Node): Node =>
  statement.type === 'ExportNamedDeclaration' && statement.declaration
    ? statement.declaration
    : statement;

const getStatementList = (
  container: Node,
  grandparent: Node | undefined
): readonly Node[] | null => {
  switch (container.type) {
    case 'Program':
    case 'BlockStatement':
    case 'StaticBlock':
    case 'TSModuleBlock':
      return container.body as readonly Node[];
    case 'SwitchCase':
      return grandparent?.type === 'SwitchStatement'
        ? grandparent.cases.flatMap((switchCase) => switchCase.consequent)
        : container.consequent;
    default:
      return null;
  }
};

/**
 * Names of the members visible inside an enum body: the members of every
 * declaration of the same enum in the statement list that holds it, in any
 * order, as TypeScript merges them.
 *
 * `ancestors` ends with the enum declaration. When the walk started at the
 * declaration or at its `export` wrapper, the list is not among the ancestors
 * and comes from `rootStatements`; without it only this declaration counts.
 */
export const collectOxcEnumMemberNames = (
  body: Node,
  ancestors: readonly Node[],
  rootStatements?: readonly Node[]
): readonly string[] => {
  const declaration = ancestors[ancestors.length - 1];
  if (body.type !== 'TSEnumBody' || declaration?.type !== 'TSEnumDeclaration') {
    return [];
  }

  let containerIndex = ancestors.length - 2;
  if (ancestors[containerIndex]?.type === 'ExportNamedDeclaration') {
    containerIndex -= 1;
  }

  const container = ancestors[containerIndex];
  const statements = container
    ? getStatementList(container, ancestors[containerIndex - 1])
    : rootStatements ?? null;
  const declarations: EnumDeclarationNode[] = [declaration];
  statements?.forEach((statement) => {
    const candidate = unwrapExportedStatement(statement);
    if (
      candidate !== declaration &&
      candidate.type === 'TSEnumDeclaration' &&
      candidate.id.name === declaration.id.name
    ) {
      declarations.push(candidate);
    }
  });

  const names: string[] = [];
  declarations.forEach((enumDeclaration) =>
    enumDeclaration.body.members.forEach((member) => {
      const name = getEnumMemberName(member);
      if (name !== null) {
        names.push(name);
      }
    })
  );

  return names;
};

const addBinding = (
  scope: OxcBindingScope,
  name: string,
  facts: BindingFacts,
  runtime: boolean
): void => {
  const existing = scope.bindings.get(name);
  if (existing) {
    existing.redeclared = true;
    return;
  }

  scope.bindings.set(name, {
    ...facts,
    name,
    redeclared: false,
    runtime,
    scope,
  });
};

const addPattern = (
  scope: OxcBindingScope,
  pattern: Node | null | undefined,
  facts: BindingFacts,
  runtime: boolean
): void => {
  collectOxcPatternIdentifierNames(pattern).forEach((name) =>
    addBinding(scope, name, facts, runtime)
  );
};

const addVariables = (
  node: VariableDeclarationNode,
  scope: OxcBindingScope,
  runtime: boolean
): void => {
  const declarationScope =
    node.kind === 'var' ? nearestOxcFunctionScope(scope) : scope;
  node.declarations.forEach((declarator) =>
    addPattern(
      declarationScope,
      declarator.id,
      { ambient: !!node.declare, declarator, kind: node.kind },
      runtime
    )
  );
};

/**
 * Declares the names that `node` binds, for a walk of
 * `visitOxcLexicalScopes` with `createOxcBindingScope` scopes: call it on
 * entering every node, with the scope, ancestors and runtime flag that the
 * walk gives for it.
 *
 * A function declared in a block is bound in that block only, as in strict
 * mode: modules are evaluated as ES modules, which are always strict.
 */
export const declareOxcBindings = (
  node: Node,
  scope: OxcBindingScope,
  runtime: boolean,
  ancestors: readonly Node[]
): void => {
  if (isOxcFunctionLike(node)) {
    // Function-like nodes open their own parameter scope: the expression name
    // and params live there, a declaration name belongs to the parent scope.
    if (node.type === 'FunctionDeclaration' && node.id && scope.parent) {
      addBinding(scope.parent, node.id.name, valueBinding('function'), runtime);
    } else if (node.type === 'FunctionExpression' && node.id) {
      addBinding(scope, node.id.name, valueBinding('function'), runtime);
    }

    node.params.forEach((param) =>
      addPattern(scope, param, valueBinding('parameter'), runtime)
    );
    return;
  }

  switch (node.type) {
    case 'VariableDeclaration':
      addVariables(node, scope, runtime);
      return;
    case 'CatchClause':
      addPattern(scope, node.param, valueBinding('catch-parameter'), runtime);
      return;
    case 'ClassDeclaration':
    case 'ClassExpression':
      if (node.id) {
        addBinding(
          scope,
          node.id.name,
          { ...valueBinding('class'), ambient: !!node.declare },
          runtime
        );
      }
      return;
    case 'TSEnumDeclaration':
      addBinding(
        scope,
        node.id.name,
        { ...valueBinding('enum'), ambient: node.declare },
        runtime
      );
      return;
    case 'TSEnumBody':
      collectOxcEnumMemberNames(node, ancestors).forEach((name) =>
        addBinding(scope, name, valueBinding('enum-member'), runtime)
      );
      return;
    case 'TSImportEqualsDeclaration':
      addBinding(scope, node.id.name, valueBinding('import-equals'), runtime);
      return;
    case 'TSModuleDeclaration':
      if (node.id.type === 'Identifier') {
        addBinding(
          scope,
          node.id.name,
          { ...valueBinding('namespace'), ambient: node.declare },
          runtime
        );
      }
      return;
    case 'ImportDeclaration':
      node.specifiers.forEach((specifier) =>
        addBinding(scope, specifier.local.name, valueBinding('import'), runtime)
      );
      break;
    default:
      break;
  }
};
