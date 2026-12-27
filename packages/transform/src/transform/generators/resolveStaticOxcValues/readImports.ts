import type { Node, Program } from 'oxc-parser';

import { collectTopLevelBindings } from '../../../utils/applyOxcProcessors/cleanupBindings';
import type { OxcStaticImportReference } from '../../../utils/collectOxcTemplateDependencies';
import { walkOxc } from '../../../utils/oxc/ast';
import { getOxcSyntacticPropertyKey } from '../../../utils/oxc/projections';
import { visitOxcScopedReferences } from '../../../utils/oxc/scopedReferences';
import { getOxcExportTable } from '../../../utils/oxcExportTable';

/**
 * The imports that the top-level bindings `names` read, directly or through
 * other declarations of the file, in the order of the reads. A read of a
 * member of a namespace counts as an import of that member.
 */
export const collectReadImports = (
  program: Program,
  names: Iterable<string>
): OxcStaticImportReference[] => {
  const { imports } = getOxcExportTable(program);
  const declarations = new Map<string, Node>();
  program.body.forEach((statement) => {
    if (statement.type !== 'ImportDeclaration') {
      collectTopLevelBindings(statement).forEach((name) =>
        declarations.set(name, statement)
      );
    }
  });

  const result: OxcStaticImportReference[] = [];
  const seen = new Set<Node | string>();
  const read = (name: string, member?: string): void => {
    const binding = imports.get(name);
    if (binding) {
      const imported = binding.imported === '*' ? member : binding.imported;
      const key = `${name}.${imported}`;
      if (imported && !seen.has(key)) {
        seen.add(key);
        result.push({ imported, local: name, source: binding.source });
      }
      return;
    }

    const declaration = declarations.get(name);
    if (!declaration || seen.has(declaration)) {
      return;
    }

    seen.add(declaration);
    const members = new Map<number, string>();
    walkOxc(declaration, (node) => {
      if (node.type === 'MemberExpression') {
        const key = getOxcSyntacticPropertyKey(node.property, node.computed);
        if (typeof key === 'string') {
          members.set(node.object.start, key);
        }
      }
    });
    visitOxcScopedReferences(
      declaration,
      'full',
      'external',
      (reference, start) => read(reference, members.get(start))
    );
  };

  [...names].forEach((name) => read(name));
  return result;
};
