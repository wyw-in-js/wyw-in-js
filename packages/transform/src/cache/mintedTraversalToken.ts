import type { TraversalTokenStates } from './traversalTokens';

/**
 * A graph traversal token minted by a cache. It remembers the store that
 * keeps its state, so every cache that is asked about it finds the same state.
 */
export class MintedTraversalToken {
  readonly #tokens: TraversalTokenStates;

  public constructor(tokens: TraversalTokenStates) {
    this.#tokens = tokens;
  }

  /** The store that minted `token`, found by a brand check of the token. */
  public static storeOf(token: object): TraversalTokenStates | undefined {
    return #tokens in token ? token.#tokens : undefined;
  }
}
