import type { TransformCacheCollection } from '../cache';
import type { RequestId } from './cacheKey';
import type { IBaseCachedEntrypoint } from './cacheTypes';
import type { TransformCacheEpoch } from './cacheLifecycle';
import { MintedTraversalToken } from './mintedTraversalToken';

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

/** Where the states of graph traversal tokens are kept. */
export interface TraversalTokenStates {
  get(token: object): GraphTraversalTokenState | undefined;
  set(token: object, state: GraphTraversalTokenState): void;
}

/**
 * The states of the graph traversal tokens minted by one epoch owner. They
 * live as long as their tokens; views of the owner mint through it.
 */
export class TraversalTokens implements TraversalTokenStates {
  private readonly states = new WeakMap<object, GraphTraversalTokenState>();

  public mint(state: GraphTraversalTokenState): object {
    const token = new MintedTraversalToken(this);
    this.states.set(token, state);
    return token;
  }

  public get(token: object): GraphTraversalTokenState | undefined {
    return this.states.get(token);
  }

  public set(token: object, state: GraphTraversalTokenState): void {
    this.states.set(token, state);
  }
}

/**
 * The store of the state of `token`: the one that minted it, or
 * `legacyStates` for an object of the caller's own.
 */
export const getTraversalTokenStates = (
  token: object,
  legacyStates: TraversalTokenStates
): TraversalTokenStates => MintedTraversalToken.storeOf(token) ?? legacyStates;
