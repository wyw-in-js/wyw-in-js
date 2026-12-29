import type {
  CallExpression,
  Expression,
  MemberExpression,
  Node,
  Program,
} from 'oxc-parser';

import { resolveBindingInIndex } from '../collectOxcTemplateDependencies/bindingResolution';
import { getProgramBindingIndex } from '../collectOxcTemplateDependencies/scopeAnalysis';
import type { Binding } from '../collectOxcTemplateDependencies/types';
import { getOxcNodeChildren } from '../oxc/ast';
import { collectOxcPatternBindingNames } from '../oxc/patterns';
import { isOxcFunctionLike } from '../oxc/runtimeSemantics';
import {
  buildOxcCodeFrameError,
  createOxcLocationLookup,
  createOxcSourceLocation,
} from '../oxc/sourceLocations';
import type {
  CallExpressionLike,
  DefinedProcessor,
  ExpressionSpan,
  OxcIdentifier,
  ProcessorUsage,
  QualifiedExpression,
  ResolvedProcessor,
  SequenceExpressionLike,
} from './types';

export const getMemberName = (node: MemberExpression): string | null => {
  if (node.computed) {
    return node.property.type === 'Literal' &&
      typeof node.property.value === 'string'
      ? node.property.value
      : null;
  }

  return node.property.type === 'Identifier' ? node.property.name : null;
};

export const unwrapQualifiedExpression = (node: Expression): Expression => {
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion' ||
    node.type === 'ParenthesizedExpression'
  ) {
    return unwrapQualifiedExpression(
      (node as QualifiedExpression & { expression: Expression }).expression
    );
  }

  if (node.type === 'SequenceExpression') {
    const sequence = node as SequenceExpressionLike;
    return unwrapQualifiedExpression(
      sequence.expressions[sequence.expressions.length - 1] ?? node
    );
  }

  return node;
};

export const getRootIdentifier = (node: Expression): OxcIdentifier | null => {
  const expression = unwrapQualifiedExpression(node);

  if (expression.type === 'Identifier') {
    return expression;
  }

  if (expression.type === 'MemberExpression') {
    return getRootIdentifier(expression.object);
  }

  if (expression.type === 'CallExpression') {
    return getRootIdentifier((expression as CallExpressionLike).callee);
  }

  return null;
};

export const getQualifiedName = (
  node: Expression,
  allowCalls = true
): string | null => {
  const expression = unwrapQualifiedExpression(node);

  if (expression.type === 'Identifier') {
    return expression.name;
  }

  if (expression.type === 'MemberExpression') {
    const object = getQualifiedName(expression.object, allowCalls);
    const member = getMemberName(expression);
    return object && member ? `${object}.${member}` : null;
  }

  if (allowCalls && expression.type === 'CallExpression') {
    return getQualifiedName((expression as CallExpressionLike).callee);
  }

  return null;
};

export const resolveDefinedProcessor = (
  callee: Expression,
  definedProcessors: Map<string, DefinedProcessor>
): ResolvedProcessor | null => {
  const qualified = getQualifiedName(callee);
  if (qualified) {
    const definedProcessor = definedProcessors.get(qualified);
    if (definedProcessor) {
      // A call on the result of a source processor belongs to the caller.
      const sourceOnly = definedProcessor[0].sourceOnly === true;
      if (sourceOnly && !getQualifiedName(callee, false)) {
        return null;
      }

      return {
        collapseQualifiedCallee: qualified.includes('.'),
        definedProcessor,
        sourceOnly,
      };
    }
  }

  const root = getRootIdentifier(callee);
  if (!root) {
    return null;
  }

  const definedProcessor = definedProcessors.get(root.name);
  return definedProcessor && definedProcessor[0].sourceOnly !== true
    ? {
        collapseQualifiedCallee: false,
        definedProcessor,
        sourceOnly: false,
      }
    : null;
};

export const isCallTagOfTaggedTemplate = (
  node: Node,
  parent: Node | null
): boolean =>
  parent?.type === 'TaggedTemplateExpression' && parent.tag === node;

export const expandReplacementTarget = (
  target: Expression,
  ancestors: Node[]
): Expression => {
  let current: Expression = target;

  for (let idx = ancestors.length - 1; idx >= 0; idx -= 1) {
    const ancestor = ancestors[idx];
    if (
      ancestor.type === 'SequenceExpression' &&
      ancestor.expressions[ancestor.expressions.length - 1] === current
    ) {
      current = ancestor as Expression;
    } else if (
      ancestor.type === 'ParenthesizedExpression' &&
      ancestor.expression === current
    ) {
      current = ancestor as Expression;
    } else {
      break;
    }
  }

  return current;
};

// Start offsets of the local identifiers that declare processors, keyed by the
// root name usages refer to them with (`styled`, or `react` for `react.styled`).
export type ProcessorDeclarations = Map<string, number[]>;

export const addProcessorDeclaration = (
  declarations: ProcessorDeclarations,
  local: string,
  start: number
): void => {
  const root = local.split('.')[0]!;
  const starts = declarations.get(root);
  if (starts) {
    starts.push(start);
  } else {
    declarations.set(root, [start]);
  }
};

const getDeclaredPatterns = (node: Node): Node[] | null => {
  if (isOxcFunctionLike(node)) {
    return node.id ? [node.id as unknown as Node, ...node.params] : node.params;
  }

  if (
    (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') &&
    node.id
  ) {
    return [node.id];
  }

  if (node.type === 'CatchClause' && node.param) {
    return [node.param];
  }

  return node.type === 'VariableDeclarator' ? [node.id] : null;
};

const isAnotherProcessorDeclaration = (
  name: string,
  pattern: Node,
  declarations: ProcessorDeclarations
): boolean => {
  const starts = declarations.get(name);
  return (
    starts !== undefined &&
    !starts.some((start) => pattern.start <= start && start < pattern.end)
  );
};

// Whether the node declares the name of a processor other than through that
// processor's own declaration, so a usage of the name may mean another binding.
const redeclaresProcessorName = (
  node: Node,
  declarations: ProcessorDeclarations
): boolean =>
  getDeclaredPatterns(node)?.some((pattern) =>
    pattern.type === 'Identifier'
      ? isAnotherProcessorDeclaration(pattern.name, pattern, declarations)
      : collectOxcPatternBindingNames(pattern).some((name) =>
          isAnotherProcessorDeclaration(name, pattern, declarations)
        )
  ) ?? false;

// Usages are found by name, but a local binding can reuse the name of a
// processor (minifiers pick short names per scope). Keep the usages whose name
// resolves to a binding that declares a processor.
const withoutShadowedUsages = (
  program: Program,
  usages: ProcessorUsage[],
  declarations: ProcessorDeclarations
): ProcessorUsage[] => {
  const index = getProgramBindingIndex(program);
  const processorBindings = new Set<Binding>();
  declarations.forEach((starts, name) => {
    starts.forEach((start) => {
      const binding = resolveBindingInIndex(index, name, start);
      if (binding) {
        processorBindings.add(binding);
      }
    });
  });

  return usages.filter((usage) => {
    const root = getRootIdentifier(usage.callee);
    if (!root || !declarations.has(root.name)) {
      return true;
    }

    const binding = resolveBindingInIndex(index, root.name, root.start);
    return (
      binding === undefined ||
      binding.kind === 'import' ||
      processorBindings.has(binding)
    );
  });
};

export const collectProcessorUsages = (
  program: Program,
  definedProcessors: Map<string, DefinedProcessor>,
  declarations: ProcessorDeclarations = new Map()
): ProcessorUsage[] => {
  const usages: ProcessorUsage[] = [];
  const ancestors: Node[] = [];
  let mayBeShadowed = false;
  let hasSourceOnly = false;

  const walk = (node: Node, parent: Node | null = null): void => {
    if (!mayBeShadowed && declarations.size > 0) {
      mayBeShadowed = redeclaresProcessorName(node, declarations);
    }

    if (
      node.type === 'TaggedTemplateExpression' ||
      node.type === 'CallExpression'
    ) {
      const callee =
        node.type === 'TaggedTemplateExpression'
          ? (node.tag as Expression)
          : (node as CallExpressionLike).callee;
      const resolved = resolveDefinedProcessor(callee, definedProcessors);
      if (
        resolved &&
        (node.type !== 'CallExpression' ||
          resolved.sourceOnly ||
          !isCallTagOfTaggedTemplate(node, parent))
      ) {
        hasSourceOnly ||= resolved.sourceOnly;
        usages.push({
          ...resolved,
          ancestors: [...ancestors],
          callee,
          replacementTarget: resolved.sourceOnly
            ? (node as Expression)
            : expandReplacementTarget(node as Expression, ancestors),
          ...(node.type === 'TaggedTemplateExpression'
            ? { kind: 'template' as const, target: node }
            : { kind: 'call' as const, target: node as CallExpression }),
        });
      }
    }

    ancestors.push(node);
    const children = getOxcNodeChildren(node);
    for (let index = 0; index < children.length; index += 1) {
      walk(children[index], node);
    }
    ancestors.pop();
  };

  walk(program);

  const ordered = (
    mayBeShadowed
      ? withoutShadowedUsages(program, usages, declarations)
      : usages
  ).sort((a, b) => a.target.start - b.target.start);

  if (!hasSourceOnly) return ordered;

  // Only a resolved processor can own a range. A shadowing parameter named
  // like a source processor must not hide real tags inside its arguments.
  let ownedEnd = 0;
  return ordered.filter(({ sourceOnly, target }) => {
    if (target.start < ownedEnd) return false;
    if (sourceOnly) ownedEnd = target.end;
    return true;
  });
};

export const expressionSpan = (expression: Expression): ExpressionSpan => ({
  end: expression.end,
  start: expression.start,
});

export const collectCallArgumentSpans = (
  node: Expression
): ExpressionSpan[] => {
  const expression = unwrapQualifiedExpression(node);

  if (expression.type === 'CallExpression') {
    const call = expression as CallExpressionLike;
    const calleeSpans = collectCallArgumentSpans(call.callee);
    const argumentSpans = call.arguments.flatMap((arg) =>
      arg.type === 'SpreadElement' ? [] : [expressionSpan(arg as Expression)]
    );
    return [...calleeSpans, ...argumentSpans];
  }

  if (expression.type === 'MemberExpression') {
    return collectCallArgumentSpans(expression.object);
  }

  return [];
};

const collectUsageExpressionSpans = (
  usage: ProcessorUsage
): ExpressionSpan[] => {
  const calleeSpans = collectCallArgumentSpans(usage.callee);
  if (usage.kind === 'template') {
    return [
      ...calleeSpans,
      ...usage.target.quasi.expressions.map((expression) =>
        expressionSpan(expression as Expression)
      ),
    ];
  }

  return [
    ...calleeSpans,
    ...usage.target.arguments.flatMap((arg) =>
      arg.type === 'SpreadElement' ? [] : [expressionSpan(arg as Expression)]
    ),
  ];
};

export const collectProcessorSpans = (
  usages: ProcessorUsage[],
  code: string,
  filename: string
) => {
  const processorManagedExpressionSpans: ExpressionSpan[] = [];
  const sourceOnlySpans: ExpressionSpan[] = [];
  const targetExpressionSpans: ExpressionSpan[] = [];
  let outerEnd = 0;
  const rejectSourceOnly = (span: ExpressionSpan): never => {
    throw buildOxcCodeFrameError(
      code,
      createOxcSourceLocation(
        span.start,
        span.end,
        createOxcLocationLookup(code),
        filename
      ),
      'A source-only processor cannot be copied into an evaluated processor argument or interpolation.'
    );
  };

  usages.forEach((usage) => {
    const span = expressionSpan(usage.target);
    processorManagedExpressionSpans.push(span);
    if (usage.sourceOnly) {
      // Extraction would copy this call into the enclosing processor's
      // evaluation helper before its own replacement can take effect.
      if (span.start < outerEnd) {
        rejectSourceOnly(span);
      }
      // The entire subtree is input to the processor. Even a nested call
      // cannot mutate values read by a later interpolation during evaluation.
      sourceOnlySpans.push(span);
    } else {
      outerEnd = Math.max(outerEnd, span.end);
      targetExpressionSpans.push(...collectUsageExpressionSpans(usage));
    }
  });

  // Local bindings can also pull source-only calls into evaluation through
  // hoisted declarations or snapshots, without syntactic nesting.
  const assertCanExtract = ({ start, end }: ExpressionSpan): void => {
    const call = sourceOnlySpans.find(
      (span) => start <= span.start && span.end <= end
    );
    if (call) rejectSourceOnly(call);
  };

  return {
    assertCanExtract: sourceOnlySpans.length ? assertCanExtract : undefined,
    processorManagedExpressionSpans,
    sourceOnlySpans,
    targetExpressionSpans,
  };
};
