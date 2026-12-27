import { parseOxcFragmentProgram } from '../oxc/parse';
import { createOxcLocationLookup } from '../oxc/sourceLocations';
import { createCallableMutationHintsReader } from '../oxcShaker/callableMutations';
import * as recursiveProof from './recursiveProof';
import * as staticCallProof from './staticCallProof';
import { collectPureAnnotatedInvocationSpans } from './pureAnnotations';
import { analyzeProgram, createSpanLookup, parseOxc } from './scopeAnalysis';
import { expressionSpanKey } from './snapshotReplay';
import { createVarReadRule } from './staticEvaluationSafety';
import { evaluateStatic } from './staticEvaluator';
import {
  toLegacyStaticValue,
  toStaticOutcome,
  unknownOutcome,
  UnknownReason,
  type StaticOutcome,
  type StaticResult,
} from './staticOutcome';
import type {
  ExpressionSpan,
  ExtractionContext,
  StaticBindings,
} from './types';

// Evaluates one expression of a source file. The `*Outcome*` functions are the
// evaluator's interface; the `*Expression*` functions keep the pre-outcome
// value contract for callers that are not migrated yet.

const evaluateOxcStaticResultAt = (
  code: string,
  filename: string,
  expressionSpan: ExpressionSpan,
  env: Map<string, unknown>,
  staticBindings: StaticBindings | undefined,
  processorManagedExpressionSpans: ExpressionSpan[],
  nodeEnvFallbacks?: ExtractionContext['nodeEnvFallbacks']
): StaticResult => {
  const program = parseOxc(code, filename);
  const analysis = analyzeProgram(program, {
    collectTargetExpressions: true,
    expressionSpanLookup: createSpanLookup([expressionSpan]),
    mutationHazardIgnoreLookup: createSpanLookup(
      processorManagedExpressionSpans
    ),
  });
  const [expression] = analysis.targetExpressions;
  if (!expression) {
    return unknownOutcome(UnknownReason.UnsupportedSyntax);
  }

  const ctx: ExtractionContext = {
    bindingIndex: analysis.bindingIndex,
    callableMutationHints: createCallableMutationHintsReader(program),
    code,
    currentInsertionPoint: 0,
    currentExpressionStart: expression.start,
    dependencyNames: new Set(),
    executionPoint: expression.start,
    expressionValues: [],
    filename,
    hoistedBindingNames: new Map(),
    hoistedDeclarations: new Map(),
    hoistedDeclarationsByInsertionPoint: new Map(),
    loc: createOxcLocationLookup(code),
    nodeEnvFallbacks,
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
    staticCallProofs: staticCallProof.createProofs(env),
    staticImportAliases: new Map(),
    staticValueCandidates: [],
    staticValues: [],
    usedNames: new Set(analysis.usedNames),
    varReadRule: createVarReadRule(),
  };

  return evaluateStatic(expression, ctx, new Map(env));
};

/** Pre-outcome value interface; `undefined` also stands for "unknown". */
export const evaluateOxcStaticExpressionAt = (
  code: string,
  filename: string,
  expressionSpan: ExpressionSpan,
  env: Map<string, unknown> = new Map(),
  staticBindings?: StaticBindings,
  processorManagedExpressionSpans: ExpressionSpan[] = [],
  nodeEnvFallbacks?: ExtractionContext['nodeEnvFallbacks']
): unknown | undefined =>
  toLegacyStaticValue(
    evaluateOxcStaticResultAt(
      code,
      filename,
      expressionSpan,
      env,
      staticBindings,
      processorManagedExpressionSpans,
      nodeEnvFallbacks
    )
  );

export const evaluateOxcStaticOutcomeAt = (
  code: string,
  filename: string,
  expressionSpan: ExpressionSpan,
  env: Map<string, unknown> = new Map(),
  staticBindings?: StaticBindings,
  processorManagedExpressionSpans: ExpressionSpan[] = []
): StaticOutcome =>
  toStaticOutcome(
    evaluateOxcStaticResultAt(
      code,
      filename,
      expressionSpan,
      env,
      staticBindings,
      processorManagedExpressionSpans
    )
  );

const evaluateOxcStaticSource = (
  source: string,
  filename: string,
  env: Map<string, unknown>,
  staticBindings: StaticBindings | undefined,
  nodeEnvFallbacks?: ExtractionContext['nodeEnvFallbacks']
): StaticResult => {
  const code = `const __wyw_static_value = ${source};`;
  const program = parseOxcFragmentProgram(code, filename);
  const declaration = program.body[0];
  const init =
    declaration?.type === 'VariableDeclaration'
      ? declaration.declarations[0]?.init
      : null;
  if (!init) {
    return unknownOutcome(UnknownReason.UnsupportedSyntax);
  }

  return evaluateOxcStaticResultAt(
    code,
    filename,
    { end: init.end, start: init.start },
    env,
    staticBindings,
    [],
    nodeEnvFallbacks
  );
};

/** Pre-outcome value interface; `undefined` also stands for "unknown". */
export const evaluateOxcStaticExpression = (
  source: string,
  filename: string,
  env: Map<string, unknown> = new Map(),
  staticBindings?: StaticBindings,
  nodeEnvFallbacks?: ExtractionContext['nodeEnvFallbacks']
): unknown | undefined =>
  toLegacyStaticValue(
    evaluateOxcStaticSource(
      source,
      filename,
      env,
      staticBindings,
      nodeEnvFallbacks
    )
  );

export const evaluateOxcStaticOutcome = (
  source: string,
  filename: string,
  env: Map<string, unknown> = new Map(),
  staticBindings?: StaticBindings
): StaticOutcome =>
  toStaticOutcome(
    evaluateOxcStaticSource(source, filename, env, staticBindings)
  );
