import type { Expression, Node, Program } from 'oxc-parser';

import type { OxcNodeEnvFallback } from '../../../utils/collectOxcTemplateDependencies';
import type { runOxcPreevalStage } from '../../../utils/oxcPreevalStage';
import type { ITransformAction, SyncScenarioFor } from '../../types';

export type AnyNode = Node & Record<string, unknown>;

export type ImportBinding = {
  imported: '*' | 'default' | string;
  local: string;
  source: string;
};

export type ExportTarget =
  | {
      expression: Expression;
      kind: 'expression';
      localName?: string;
    }
  | {
      imported: 'default' | string;
      kind: 'import';
      source: string;
    };

/** Code that may change `name` after its declaration. */
export type LaterChange = {
  filename: string;
  name: string;
  /** The column is zero-based. Not known for some places in generated code. */
  place?: { column: number; line: number };
};

export type StaticExportResult = {
  callable?: 'zero-arg';
  dependencies: string[];
  // Those of the declarations that the value was computed from, in this file
  // and in the files the value comes from.
  laterChanges?: ReadonlySet<LaterChange>;
  // Those that the value was computed with, in this file and in the files the
  // value comes from.
  nodeEnvFallbacks?: ReadonlySet<OxcNodeEnvFallback>;
  // True when the candidate's value is a runtime callback (function)
  // already represented in the bundle as the locally-defined `_exp =
  // () => ...` arrow. The file does not need evalFile because of this
  // candidate, but the helper declaration must NOT be pruned — the
  // runtime call site relies on it.
  runtimeOnly?: boolean;
  sideEffectDependencies?: string[];
  sideEffectImportLocals?: string[];
  value: unknown;
};

// A failed export resolution, with the files it keeps: the export file, every
// star source it checked and the files of the refused links of its chain. An
// edit of any of them can change the answer.
export type StaticExportRefusal = {
  dependencies: string[];
  refused: true;
};

export type StaticExportOutcome = StaticExportRefusal | StaticExportResult;

// The memo of one resolution: the outcome of each export, keyed by
// `${filename}\0${exportedName}`, and the resolved file of each `export *`
// source, keyed by `${importer}\0${source}` (null when it does not resolve).
// Resolving a source does not depend on the name looked up through it.
// `laterChanges` and `nodeEnvFallbacks` collect those of the export or candidate
// in progress.
export type StaticExportMemo = {
  laterChanges: Set<LaterChange>;
  nodeEnvFallbacks: Set<OxcNodeEnvFallback>;
  outcomes: Map<string, StaticExportOutcome>;
  starSources: Map<string, string | null>;
};

export const createStaticExportMemo = (): StaticExportMemo => ({
  laterChanges: new Set(),
  nodeEnvFallbacks: new Set(),
  outcomes: new Map(),
  starSources: new Map(),
});

export const isStaticExportRefusal = (
  outcome: StaticExportOutcome
): outcome is StaticExportRefusal => 'refused' in outcome;

// Static cache entries keep one version per file: an entry answers only the
// content hash and the raw request name (query included) it was computed for.
export type StaticFileAnalysis = {
  code: string;
  codeHash: string;
  filename: string;
  program: Program;
};

export type StaticFileHashCacheEntry = {
  hash: string;
  mtimeMs: number;
  size: number;
};

export type StaticMetadataPreevalCacheEntry = {
  codeHash: string;
  filename: string;
  result: ReturnType<typeof runOxcPreevalStage> | null;
};

// Both kinds of entry are current only while the files they read keep their
// hashes. Refusals also carry an attempt counter so we can retry a bounded
// number of times before accepting the failure as stable. This avoids both:
// (a) poisoning the cache forever from a transient resolver failure
// (b) thundering-herd retries where every consumer re-walks a stable miss
export type StaticExportCacheEntry = {
  codeHash: string;
  dependencyHashes: Map<string, string>;
  filename: string;
} & (
  | {
      attempts: number;
      result: StaticExportRefusal;
    }
  | {
      result: StaticExportResult;
    }
);

export const STATIC_EXPORT_MAX_NULL_ATTEMPTS = 2;
export const GENERATED_HELPER_NAME_RE = /^_exp\d*$/;

export type StaticExpressionOptions = {
  allowMetadataCalls?: boolean;
  ignoredMutableCallArgumentNames?: Set<string>;
  // Names of same-file locals whose value the resolver already knows
  // out-of-band (e.g. processor className strings from
  // applyOxcProcessors). Skip walking into their inits during
  // dependency collection — `const x = css`...`` has a
  // TaggedTemplateExpression init that fails isSafeStaticExpression,
  // but we don't need to walk it because `x`'s value is already
  // resolved.
  preResolvedLocals?: ReadonlySet<string>;
  // Local names of imports registered as pure helpers via
  // pluginOptions.staticBindings (e.g. `cx` from '@linaria/core',
  // `isFlagPresent` from './flags'). CallExpressions whose callee is
  // in this set are admitted by isSafeStaticExpression provided every
  // arg is itself safe-static. The actual invocation happens in
  // evaluateStatic via the env-bound function.
  staticHelperLocals?: ReadonlySet<string>;
};

export type StaticResolveDebugPhase =
  | 'candidate'
  | 'entrypoint'
  | 'export'
  | 'import'
  | 'processor-metadata';

export type StaticResolveDebugStatus = 'rejected' | 'resolved' | 'skipped';

export type StaticResolveDebugEvent = {
  candidate?: string;
  dependency?: string;
  exported?: string;
  filename: string;
  imported?: string;
  importer?: string;
  phase: StaticResolveDebugPhase;
  reason?: string;
  source?: string;
  status: StaticResolveDebugStatus;
};

export type Range = {
  end: number;
  start: number;
};

export type StaticExpressionDependencies = {
  // Code that may change a value that the expression reads, after the
  // declaration of that value.
  changedLater?: { name: string; node: Node };
  imports: ImportBinding[];
};

export type PreparedProcessorTarget = {
  dependencies: StaticExpressionDependencies;
  evaluationCode?: string;
  evaluationSpan?: Range;
  expression: Expression;
  opaqueRuntimeBase: boolean;
};

export type OpaqueRuntimeImportProof = {
  dependencies: string[];
  names: Set<string>;
};

export type ResolveStaticImportValue = (
  action: ITransformAction,
  importer: string,
  binding: Pick<ImportBinding, 'imported' | 'source'>,
  stack: Set<string>,
  memo: StaticExportMemo
) => SyncScenarioFor<StaticExportResult | null>;

export type ResolveStaticExportValue = (
  action: ITransformAction,
  filename: string,
  exportedName: string,
  stack: Set<string>,
  memo: StaticExportMemo
) => SyncScenarioFor<StaticExportResult | null>;

export type StaticExportResolverContext = {
  resolveImportValue: ResolveStaticImportValue;
  resolveStaticExport: ResolveStaticExportValue;
};
