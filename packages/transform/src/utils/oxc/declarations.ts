import type { Node } from 'oxc-parser';

type EnumDeclarationNode = Extract<Node, { type: 'TSEnumDeclaration' }>;
type EnumMemberNode = Extract<Node, { type: 'TSEnumMember' }>;

// ECMA-262 IdentifierName: https://tc39.es/ecma262/#prod-IdentifierName
const identifierNameRe = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u;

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
