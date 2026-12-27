import type { Node } from 'oxc-parser';

import { isOxcFunctionLike } from '../oxc/runtimeSemantics';
import { findResolvedReferences as getReferences } from './bindingResolution';
import * as timeline from './mutationTimeline';
import * as recursiveProof from './recursiveProof';
import type { EvalEnv } from './staticEvaluationRuntime';
import type {
  ExtractionContext,
  OxcNodeEnvFallback,
  StaticCallProof,
  StaticCallProofs,
  StaticCallProofReads,
} from './types';

export const createProofs = (
  names: ReadonlyMap<string, unknown> = new Map()
): StaticCallProofs => ({ found: new Map(), names, pure: [] });

type Prove = (proofCtx: ExtractionContext, proofEnv: EvalEnv) => boolean;

const proveFor = (
  node: Node,
  ctx: ExtractionContext,
  env: EvalEnv,
  prove: Prove
): boolean => {
  const { found, pure } = ctx.staticCallProofs;
  const pureBefore = pure.length;
  const isPure = recursiveProof.run(
    node,
    env.size === 0
      ? ctx.staticCallProof
      : recursiveProof.partial(ctx.staticCallProof),
    () =>
      prove(
        {
          ...ctx,
          currentExpressionStart: node.start,
          rootMutationHazardsByBinding: timeline.withoutTimelineMapNode(
            ctx.rootMutationHazardsByBinding,
            node
          ),
          staticCallProof: recursiveProof.partial(ctx.staticCallProof),
        },
        env
      )
  );
  if (!isPure) {
    // The calls that were proved meanwhile took this one for pure.
    pure.splice(pureBefore).forEach((proof) => {
      const proofs = found.get(proof.node)!;
      proofs.splice(proofs.indexOf(proof), 1);
    });
    ctx.proofReads?.refusedCalls.add(node);
    getReferences(node, ctx.bindingIndex).forEach(({ binding, name }) => {
      const fn = binding?.functionNode ?? binding?.declarator?.init;
      // A function has its own name in its body: it does not lift a refusal.
      if (!env.has(name) && !(fn && isOxcFunctionLike(fn))) {
        ctx.proofReads?.missingNames.add(name);
      }
    });
  }
  return isPure;
};

const findProof = (
  node: Node,
  { executionPoint, staticCallProof, staticCallProofs }: ExtractionContext
): StaticCallProof | undefined =>
  staticCallProofs.found.get(node)?.find(
    (proof) =>
      [...proof.reads.varEnds].every(
        (end) => executionPoint < end === proof.executionPoint < end
      ) &&
      // A call that is being proved is taken for pure: it may lift a refusal.
      !staticCallProof.shared.active.some((call) =>
        proof.reads.refusedCalls.has(call)
      )
  );

/**
 * Proves the call where it stands, without the names and the values of the
 * code that asks.
 */
const proveForEveryone = (
  node: Node,
  ctx: ExtractionContext,
  prove: Prove
): void => {
  const { found, names, pure } = ctx.staticCallProofs;
  const values: EvalEnv = new Map(names);
  const nodeEnvFallbacks = new Set<OxcNodeEnvFallback>();
  const reads: StaticCallProofReads = {
    missingNames: new Set(),
    refusedCalls: new Set(),
    varEnds: new Set(),
  };
  const varReadRule = { ...ctx.varReadRule, decidedByExecutionPoint: false };
  const proofCtx = {
    ...ctx,
    nodeEnvFallbacks,
    proofReads: reads,
    staticCallProof: recursiveProof.partial(ctx.staticCallProof),
    varReadRule,
  };
  const attempt = () => proveFor(node, proofCtx, values, prove);
  let isPure: boolean | null = attempt();
  if (isPure) {
    // What it has refused on the way does not matter for the answer.
    reads.missingNames.clear();
    reads.refusedCalls.clear();
  }
  // If the values that the proof has found lift the refusal, the answer
  // depends on the values of who asks.
  for (let known = names.size; isPure === false && values.size > known; ) {
    known = values.size;
    if (attempt()) {
      isPure = null;
    }
  }

  const proof = {
    decidedByExecutionPoint: varReadRule.decidedByExecutionPoint,
    executionPoint: ctx.executionPoint,
    isPure,
    node,
    nodeEnvFallbacks,
    reads,
    values,
  };
  found.set(node, [...(found.get(node) ?? []), proof]);
  if (isPure) {
    pure.push(proof);
  }
};

/** An evaluation that starts with this call proves it with its own values. */
const isStart = (ctx: ExtractionContext, env: EvalEnv): boolean =>
  ctx.staticCallProof.completed !== null && env.size === 0;

/**
 * The answer that is known without the asker, if there is one. Hands over what
 * its proof has read.
 */
export const getAnswer = (
  node: Node,
  ctx: ExtractionContext,
  env: EvalEnv
): boolean | undefined => {
  const proof = isStart(ctx, env) ? undefined : findProof(node, ctx);
  if (
    !proof ||
    proof.isPure === null ||
    // A name that had no value has one here: it may lift the refusal.
    [...proof.reads.missingNames].some(
      (name) => env.has(name) && !proof.values.has(name)
    )
  ) {
    return undefined;
  }

  proof.values.forEach((value, name) => env.has(name) || env.set(name, value));
  proof.nodeEnvFallbacks.forEach(
    (fallback) => ctx.nodeEnvFallbacks?.add(fallback)
  );
  if (proof.decidedByExecutionPoint) {
    ctx.varReadRule.decidedByExecutionPoint = true;
  }
  const { proofReads } = ctx;
  if (proofReads) {
    proof.reads.missingNames.forEach((name) =>
      proofReads.missingNames.add(name)
    );
    proof.reads.refusedCalls.forEach((call) =>
      proofReads.refusedCalls.add(call)
    );
    proof.reads.varEnds.forEach((end) => proofReads.varEnds.add(end));
  }
  return proof.isPure;
};

/** Proves a call that has no answer yet. */
export const run = (
  node: Node,
  ctx: ExtractionContext,
  env: EvalEnv,
  prove: Prove
): boolean => {
  if (
    !isStart(ctx, env) &&
    !ctx.staticCallProof.shared.active.includes(node) &&
    !findProof(node, ctx)
  ) {
    proveForEveryone(node, ctx, prove);
    const answer = getAnswer(node, ctx, env);
    if (answer !== undefined) {
      return answer;
    }
  }

  return proveFor(node, ctx, env, prove);
};
