import type { ExpressionValue, ValueType } from '@wyw-in-js/shared';
import type {
  AssignmentExpression,
  Expression,
  Node,
  Program,
  TemplateLiteral,
  UpdateExpression,
  VariableDeclaration,
  VariableDeclarator,
} from 'oxc-parser';

import type { OxcEdit } from '../oxc/fileEdits';
import type { OxcFunctionLike } from '../oxc/runtimeSemantics';
import type { OxcLocationLookup } from '../oxc/sourceLocations';
import type { CallableMutationHints } from '../oxcShaker/callableMutations';
import type { RecursiveProofState } from './recursiveProof';

export type OxcFunctionLikeNode = OxcFunctionLike;
export type BindingKind = 'function' | 'import' | 'param' | 'variable';
export type ScopedDeclarationKind = 'const' | 'let' | 'var';

export type Binding = {
  declarationKind?: ScopedDeclarationKind;
  declaredAt: number;
  declaration: VariableDeclaration | null;
  declarator: VariableDeclarator | null;
  functionNode?: OxcFunctionLikeNode | null;
  imported?: 'default' | '*' | string;
  importedFrom?: string;
  isIteration?: boolean;
  isRoot: boolean;
  kind: BindingKind;
  name: string;
  scope: Scope;
};

export type BindingIndex = {
  readonly bindingsByName: ReadonlyMap<string, readonly Binding[]>;
  readonly referenceScopesByStart: ReadonlyMap<number, Scope>;
};

export type SpanLookup = Set<string> | null;

export type LocationLookup = OxcLocationLookup;

export type ExpressionSpan = {
  end: number;
  start: number;
};

export type MutationSpan = Pick<Node, 'end' | 'start'>;

export type MutationTimeline<T extends MutationSpan = Node> = {
  readonly byEnd: readonly T[];
  readonly byStart: readonly T[];
};

export type MutationTimelineMap<T extends MutationSpan = Node> = ReadonlyMap<
  string,
  MutationTimeline<T>
>;

export type MutationTimelineLookup<T extends MutationSpan = Node> = Pick<
  MutationTimelineMap<T>,
  'get' | 'size'
>;

export type Scope = {
  bindings: Map<string, Binding>;
  deferredFunctionNode?: Node;
  depth: number;
  end: number;
  functionBoundary: boolean;
  params: Set<string>;
  parent: Scope | null;
  root: boolean;
  start: number;
};

export type ReferenceIdentifier = {
  end: number;
  name: string;
  start: number;
};

export type ResolvedReference = Readonly<
  ReferenceIdentifier & { binding: Binding | null }
>;

export type OxcStaticImportReference = {
  imported: 'default' | string;
  importLocal?: string;
  local: string;
  source: string;
};

export type OxcStaticValue = {
  name: string;
  value: unknown;
};

export type OxcStaticValueCandidate = {
  imports: OxcStaticImportReference[];
  inlineConstants?: Record<string, unknown>;
  mutationGuards?: StaticLocalExpression[];
  name: string;
  /** Those of the local objects that are values in the source. */
  nodeEnvFallbacks?: OxcNodeEnvFallback[];
  /** The start of the interpolation, when its value depends on `NODE_ENV`. */
  nodeEnvPlace?: OxcNodeEnvFallback['place'];
  source: string;
};

export type OxcPureCallHint = {
  /** The hint is useful even when no candidate guard reached the resolver. */
  actionableWithoutRejection?: boolean;
  callEnd: number;
  callColumn: number;
  callFilename: string;
  callLine: number;
  callSource: string;
  callStart: number;
  expressionName: string;
  expressionSource: string;
};

/**
 * An expression whose static value in `eval.strategy` "static" is the one
 * that the source position of a `var` read gives, as earlier versions
 * computed it, because no value is known where the expression runs.
 */
export type OxcStaticVarReadFallback = {
  /** Zero-based. */
  column: number;
  filename: string;
  line: number;
  source: string;
};

/**
 * An expression that counts `process.env.NODE_ENV` as not set, while the value
 * it has in this build gives another result.
 */
export type OxcNodeEnvFallback = {
  filename: string;
  /** The column is zero-based. Not known for some reads in generated code. */
  place?: { column: number; line: number };
  source: string;
};

export type TemplateExtractionResult = {
  code: string;
  dependencyNames: string[];
  expressionValues: Omit<ExpressionValue, 'buildCodeFrameError'>[];
  /** Those that a value in `staticValues` or in `code` was computed with. */
  nodeEnvFallbacks?: OxcNodeEnvFallback[];
  pureCallHints: OxcPureCallHint[];
  replacements: OxcEdit[];
  staticValueCandidates: OxcStaticValueCandidate[];
  staticValues: OxcStaticValue[];
  staticVarReadFallbacks?: OxcStaticVarReadFallback[];
  /** Source identifiers and any additional bindings allocated by extraction. */
  usedNames?: Set<string>;
};

export type StaticBindings = Record<string, Record<string, unknown>>;

export type ExtractedExpression = {
  expressionCode: string;
  hasInlinableLocalReference?: boolean;
  importedFrom: string[];
  inlinedNodeEnvFallbacks?: OxcNodeEnvFallback[];
  kind: ValueType.FUNCTION | ValueType.LAZY;
  nodeEnvFallbacks?: OxcNodeEnvFallback[];
  pastedNodeEnvFallbacks?: OxcNodeEnvFallback[];
  pureCallHints?: Array<
    Omit<OxcPureCallHint, 'expressionName' | 'expressionSource'>
  >;
  staticExpressionCode?: string;
  staticImports: OxcStaticImportReference[];
  staticMutationGuards: StaticLocalExpression[];
  staticValue?: unknown;
  /** The static value comes from the source position of a `var` read. */
  staticValueFromSourcePosition?: boolean;
};

export type StaticLocalExpression = {
  importedFrom: string[];
  imports: OxcStaticImportReference[];
  pureCallHintSpan?: ExpressionSpan;
  source: string;
};

export type MutationHazardGuardMap = ReadonlyMap<
  string,
  ReadonlyMap<Node, readonly Expression[] | null>
>;

export type ProgramAnalysis = {
  bindingIndex: BindingIndex;
  rootMutationHazardGuardsByBinding: MutationHazardGuardMap;
  rootMutationHazardsByBinding: MutationTimelineMap;
  rootMutationsByBinding: MutationTimelineMap<
    AssignmentExpression | UpdateExpression
  >;
  targetExpressions: Expression[];
  templateLiterals: TemplateLiteral[];
  usedNames: Set<string>;
};

/**
 * How the static evaluator decides whether a module `var` is assigned where
 * it is read.
 */
export type VarReadRule = {
  /**
   * Set when the execution point decided a read that the source position of
   * the expression would decide otherwise.
   */
  decidedByExecutionPoint: boolean;
  /**
   * Compare the source position of the expression instead of the execution
   * point, as earlier versions did.
   */
  readonly sourcePosition: boolean;
};

/** What the answer of a proof depends on besides its values. */
export type StaticCallProofReads = {
  /** The names and the cached values that had no value. */
  missingNames: Set<string>;
  refusedCalls: Set<Node>;
  /** Where the `var` declarations end: before that point they are unassigned. */
  varEnds: Set<number>;
};

/** Whether a call is pure, with what its proof has read. */
export type StaticCallProof = {
  decidedByExecutionPoint: boolean;
  executionPoint: number;
  /** `null` when the answer depends on the values of who asks. */
  isPure: boolean | null;
  node: Node;
  nodeEnvFallbacks: ReadonlySet<OxcNodeEnvFallback>;
  reads: StaticCallProofReads;
  values: ReadonlyMap<string, unknown>;
};

export type StaticCallProofs = {
  found: Map<Node, StaticCallProof[]>;
  /** The names that an evaluation knows from the start, with their values. */
  names: ReadonlyMap<string, unknown>;
  /** The proofs of the pure calls in the order in which they were found. */
  pure: StaticCallProof[];
};

export type ExtractionContext = {
  /** Check local source copied into an evaluation helper. */
  assertCanExtract?: (span: ExpressionSpan) => void;
  bindingIndex: BindingIndex;
  callableMutationHints: () => CallableMutationHints;
  code: string;
  currentInsertionPoint: number;
  currentExpressionStart: number;
  dependencyNames: Set<string>;
  /**
   * The position in the module where the evaluated code runs: the end of the
   * module for an extracted expression, which runs lazily, the declarator for
   * the initializer of a binding. A module `var` is assigned there only when
   * its declarator ends before it.
   */
  executionPoint: number;
  expressionValues: Omit<ExpressionValue, 'buildCodeFrameError'>[];
  filename: string;
  hoistedBindingNames: Map<string, string>;
  hoistedDeclarations: Map<string, string>;
  hoistedDeclarationsByInsertionPoint: Map<number, string[]>;
  loc: LocationLookup;
  /** Collects them when set, see `recordNodeEnvFallback`. */
  nodeEnvFallbacks?: Set<OxcNodeEnvFallback>;
  processorManagedExpressionSpans: Set<string>;
  program: Program;
  /** Collects them while a call is being proved, see `staticCallProof`. */
  proofReads?: StaticCallProofReads;
  pureAnnotatedInvocationSpans: Set<string>;
  replacements: OxcEdit[];
  rootMutationHazardGuardsByBinding: MutationHazardGuardMap;
  rootMutationHazardsByBinding: MutationTimelineLookup;
  rootMutationsByBinding: MutationTimelineMap<
    AssignmentExpression | UpdateExpression
  >;
  staticBindings?: StaticBindings;
  staticImportAliases: Map<string, string>;
  staticCallProof: RecursiveProofState<Node>;
  staticCallProofs: StaticCallProofs;
  staticValueCandidates: OxcStaticValueCandidate[];
  staticValues: OxcStaticValue[];
  usedNames: Set<string>;
  varReadRule: VarReadRule;
};
