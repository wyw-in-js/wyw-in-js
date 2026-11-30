import type { TransformCacheCollection } from '../cache';
import type { RequestId } from './cacheKey';
import type { IBaseCachedEntrypoint } from './cacheTypes';
import type { TransformCacheEpoch } from './cacheLifecycle';

export type GraphTraversalTokenState =
  | {
      epoch: TransformCacheEpoch;
      kind: 'epoch';
      recoveryOwner?: object;
    }
  | {
      kind: 'legacy';
      owner: TransformCacheCollection<IBaseCachedEntrypoint>;
      version: number;
      visited: Set<RequestId>;
    };

/**
 * A graph traversal token minted by a cache. It remembers the store that
 * keeps its state, so every cache that is asked about it finds the same state.
 */
interface MintedTraversalToken {
  readonly tokens: TraversalTokens;
}

/**
 * The states of the graph traversal tokens minted by one epoch owner. They
 * live as long as their tokens; views of the owner mint through it.
 */
export class TraversalTokens {
  private readonly states = new WeakMap<object, GraphTraversalTokenState>();

  public mint(state: GraphTraversalTokenState): object {
    const token: MintedTraversalToken = { tokens: this };
    this.states.set(token, state);
    return token;
  }

  public get(token: object): GraphTraversalTokenState | undefined {
    return this.states.get(token);
  }

  /** Whether this store minted `token`. */
  public has(token: object): boolean {
    return this.states.has(token);
  }

  public set(
    token: MintedTraversalToken,
    state: GraphTraversalTokenState
  ): void {
    this.states.set(token, state);
  }
}

/** Whether a cache minted `token`; any other object is the caller's own. */
export const isMintedTraversalToken = (
  token: object
): token is MintedTraversalToken =>
  'tokens' in token &&
  token.tokens instanceof TraversalTokens &&
  token.tokens.has(token);

/** The state of `token`; a caller's own object has it in `legacyStates`. */
export const findTraversalTokenState = (
  token: object,
  legacyStates: WeakMap<object, GraphTraversalTokenState>
): GraphTraversalTokenState | undefined =>
  isMintedTraversalToken(token)
    ? token.tokens.get(token)
    : legacyStates.get(token);
