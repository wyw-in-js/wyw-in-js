import type { EvalStrategy, ExpressionValue } from '@wyw-in-js/shared';
import { ValueType } from '@wyw-in-js/shared';
import type { Expression, Program } from 'oxc-parser';
import { DEFAULT_EVAL_STRATEGY } from '../evalStrategy';
import { applyOxcEdits } from '../oxc/fileEdits';
import { createOxcLocationLookup } from '../oxc/sourceLocations';
import { createCallableMutationHintsReader } from '../oxcShaker/callableMutations';
import { collectEagerIdentifierMutationTargets } from './expressionReplacements';
import { resolveBindingAt, getSourceLocation } from './scopeAnalysis';
import { addHoistedCode, expressionSpanKey } from './snapshotReplay';
import { allocateExpressionName } from './staticLocalPlanning';
import * as recursiveProof from './recursiveProof';
import * as staticCallProof from './staticCallProof';
import { collectPureAnnotatedInvocationSpans } from './pureAnnotations';
import { createVarReadRule } from './staticEvaluationSafety';
import type {
  Binding,
  ExtractedExpression,
  ExpressionSpan,
  ExtractionContext,
  OxcPureCallHint,
  OxcStaticImportReference,
  OxcNodeEnvFallback,
  OxcStaticVarReadFallback,
  ProgramAnalysis,
  StaticBindings,
  StaticLocalExpression,
  TemplateExtractionResult,
} from './types';

const getInsertionPoints = (
  program: Program,
  expressions: Expression[]
): number[] => {
  if (expressions.length === 0) {
    return [];
  }

  if (program.body.length === 0) {
    return expressions.map(() => 0);
  }

  const insertionPoints: number[] = [];
  let ownerIndex = 0;

  expressions.forEach((expression) => {
    const { end, start } = expression;
    while (
      ownerIndex < program.body.length - 1 &&
      program.body[ownerIndex]!.end < start
    ) {
      ownerIndex += 1;
    }

    let owner: Program['body'][number] | undefined = program.body[ownerIndex];
    if (!owner || owner.start > start || owner.end < end) {
      owner = program.body.find(
        (statement) => statement.start <= start && statement.end >= end
      );
    }

    insertionPoints.push(owner?.start ?? 0);
  });

  return insertionPoints;
};

export type ExpressionExtractionOptions = {
  allowSnapshotWriteFallback?: boolean;
  assertCanExtract?: ExtractionContext['assertCanExtract'];
  evaluate?: boolean;
  processorManagedExpressionSpans?: ExpressionSpan[];
  staticBindings?: StaticBindings;
  strategy?: EvalStrategy;
};

export const createExpressionExtractor = ({
  extractExpression,
  literalExpressionValue,
  requiresSnapshotReplay,
}: {
  extractExpression: (
    expression: Expression,
    ctx: ExtractionContext,
    evaluate: boolean,
    fallbackBindings: ReadonlySet<Binding>,
    strategy: EvalStrategy
  ) => ExtractedExpression;
  literalExpressionValue: (
    expression: Expression,
    ctx: ExtractionContext
  ) => Omit<ExpressionValue, 'buildCodeFrameError'> | null;
  requiresSnapshotReplay: (binding: Binding, ctx: ExtractionContext) => boolean;
}) => {
  return (
    code: string,
    filename: string,
    program: Program,
    analysis: Pick<
      ProgramAnalysis,
      | 'bindingIndex'
      | 'rootMutationHazardGuardsByBinding'
      | 'rootMutationHazardsByBinding'
      | 'rootMutationsByBinding'
      | 'usedNames'
    >,
    expressions: Expression[],
    {
      allowSnapshotWriteFallback = false,
      assertCanExtract,
      evaluate = false,
      processorManagedExpressionSpans = [],
      staticBindings,
      strategy = DEFAULT_EVAL_STRATEGY,
    }: ExpressionExtractionOptions
  ): TemplateExtractionResult => {
    if (expressions.length === 0) {
      return {
        code,
        dependencyNames: [],
        expressionValues: [],
        pureCallHints: [],
        replacements: [],
        staticValueCandidates: [],
        staticValues: [],
      };
    }

    const insertionPoints = getInsertionPoints(program, expressions);
    const ctx: ExtractionContext = {
      assertCanExtract,
      bindingIndex: analysis.bindingIndex,
      callableMutationHints: createCallableMutationHintsReader(program),
      code,
      currentInsertionPoint: insertionPoints[0] ?? 0,
      currentExpressionStart: expressions[0].start,
      dependencyNames: new Set(),
      // Extracted expressions run lazily, after the whole module.
      executionPoint: code.length,
      expressionValues: [],
      filename,
      hoistedBindingNames: new Map(),
      hoistedDeclarations: new Map(),
      hoistedDeclarationsByInsertionPoint: new Map(),
      loc: createOxcLocationLookup(code),
      processorManagedExpressionSpans: new Set(
        processorManagedExpressionSpans.map(expressionSpanKey)
      ),
      program,
      pureAnnotatedInvocationSpans: collectPureAnnotatedInvocationSpans(
        code,
        filename,
        program
      ),
      replacements: [],
      rootMutationHazardGuardsByBinding:
        analysis.rootMutationHazardGuardsByBinding,
      rootMutationHazardsByBinding: analysis.rootMutationHazardsByBinding,
      rootMutationsByBinding: analysis.rootMutationsByBinding,
      staticBindings,
      staticCallProof: recursiveProof.create(),
      staticCallProofs: staticCallProof.createProofs(),
      staticImportAliases: new Map(),
      staticValueCandidates: [],
      staticValues: [],
      usedNames: new Set(analysis.usedNames),
      varReadRule: createVarReadRule(),
    };

    const snapshotWriteFallbackBindings = new Set<Binding>();
    const pureCallHints: OxcPureCallHint[] = [];
    const nodeEnvFallbacks: OxcNodeEnvFallback[] = [];
    const staticVarReadFallbacks: OxcStaticVarReadFallback[] = [];
    if (allowSnapshotWriteFallback) {
      expressions.forEach((expression, index) => {
        ctx.currentInsertionPoint = insertionPoints[index] ?? 0;
        ctx.currentExpressionStart = expression.start;
        collectEagerIdentifierMutationTargets(expression).forEach((target) => {
          const binding = resolveBindingAt(ctx, target.name, target.start);
          if (binding && requiresSnapshotReplay(binding, ctx)) {
            snapshotWriteFallbackBindings.add(binding);
          }
        });
      });
    }

    expressions.forEach((expression, index) => {
      ctx.currentInsertionPoint = insertionPoints[index] ?? 0;
      ctx.currentExpressionStart = expression.start;

      const literal = literalExpressionValue(expression, ctx);
      if (literal) {
        ctx.expressionValues.push(literal);
        return;
      }

      const {
        expressionCode,
        hasInlinableLocalReference,
        importedFrom,
        inlinedNodeEnvFallbacks = [],
        kind,
        nodeEnvFallbacks: expressionNodeEnvFallbacks = [],
        pastedNodeEnvFallbacks = [],
        pureCallHints: expressionPureCallHints = [],
        staticExpressionCode,
        staticImports,
        staticMutationGuards,
        staticValue,
        staticValueFromSourcePosition,
      } = extractExpression(
        expression,
        ctx,
        evaluate,
        snapshotWriteFallbackBindings,
        strategy
      );
      const expName = allocateExpressionName(ctx);
      nodeEnvFallbacks.push(...pastedNodeEnvFallbacks);
      pureCallHints.push(
        ...expressionPureCallHints.map((hint) => ({
          ...hint,
          expressionName: expName,
          expressionSource: ctx.code.slice(expression.start, expression.end),
        }))
      );

      addHoistedCode(
        expName,
        `const ${expName} = () => (${expressionCode});`,
        ctx
      );
      if (staticValue !== undefined && kind !== ValueType.FUNCTION) {
        ctx.staticValues.push({
          name: expName,
          value: staticValue,
        });
        nodeEnvFallbacks.push(...expressionNodeEnvFallbacks);
        if (staticValueFromSourcePosition) {
          const { column, line } = ctx.loc(expression.start);
          staticVarReadFallbacks.push({
            column,
            filename,
            line,
            source: ctx.code.slice(expression.start, expression.end),
          });
        }
      } else if (
        (staticImports.length > 0 ||
          hasInlinableLocalReference ||
          staticExpressionCode !== undefined) &&
        kind !== ValueType.FUNCTION
      ) {
        const uniqueImports = new Map<string, OxcStaticImportReference>();
        staticImports.forEach((item) => {
          uniqueImports.set(
            `${item.local}\0${item.importLocal ?? ''}\0${item.source}\0${
              item.imported
            }`,
            item
          );
        });
        const uniqueMutationGuards = new Map<string, StaticLocalExpression>();
        staticMutationGuards.forEach((guard) => {
          const hintSpan = guard.pureCallHintSpan;
          const key = hintSpan
            ? `${guard.source}\0${hintSpan.start}:${hintSpan.end}`
            : guard.source;
          uniqueMutationGuards.set(key, guard);
        });
        const candidateSource = staticExpressionCode ?? expressionCode;
        ctx.staticValueCandidates.push({
          imports: [...uniqueImports.values()],
          ...(uniqueMutationGuards.size > 0
            ? { mutationGuards: [...uniqueMutationGuards.values()] }
            : {}),
          name: expName,
          ...(inlinedNodeEnvFallbacks.length > 0
            ? { nodeEnvFallbacks: inlinedNodeEnvFallbacks }
            : {}),
          ...(candidateSource.includes('NODE_ENV')
            ? { nodeEnvPlace: ctx.loc(expression.start) }
            : {}),
          source: candidateSource,
        });
      }
      ctx.replacements.push({
        start: expression.start,
        end: expression.end,
        value: `${expName}()`,
      });
      ctx.expressionValues.push({
        ex: {
          loc: getSourceLocation(expression.start, expression.end, ctx),
          name: expName,
          type: 'Identifier',
        },
        importedFrom,
        kind,
        source: ctx.code.slice(expression.start, expression.end),
      } as unknown as Omit<ExpressionValue, 'buildCodeFrameError'>);
    });

    ctx.hoistedDeclarationsByInsertionPoint.forEach((declarations, point) => {
      ctx.replacements.push({
        start: point,
        end: point,
        value: `${declarations.join('\n')}\n`,
      });
    });

    return {
      code: applyOxcEdits(code, ctx.replacements),
      dependencyNames: [...ctx.dependencyNames],
      expressionValues: ctx.expressionValues,
      ...(nodeEnvFallbacks.length > 0 ? { nodeEnvFallbacks } : {}),
      pureCallHints,
      replacements: ctx.replacements,
      staticValueCandidates: ctx.staticValueCandidates,
      staticValues: ctx.staticValues,
      ...(staticVarReadFallbacks.length > 0 ? { staticVarReadFallbacks } : {}),
      usedNames: ctx.usedNames,
    };
  };
};
