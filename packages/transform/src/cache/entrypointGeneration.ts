/**
 * The generations of entrypoint values in one module graph. The generation of
 * a value is the clock of that graph when the value was created, or, for a
 * value created outside the pipeline, when the graph first published it. It
 * lives on the value itself, under a key that only this graph knows, so a
 * value carries it wherever the graph publishes it, and a value published in
 * two graphs has one generation in each of them.
 */
export class EntrypointGenerations {
  private readonly key = Symbol('wyw-in-js entrypoint generation');

  /**
   * The generation of `value` in this graph, if it has one. A value that
   * cannot take a property counts as the oldest generation, 0: the graph then
   * finds it stale after any change in its closure, never current after one.
   */
  public read(value: unknown): number | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const generation = (value as Record<symbol, number | undefined>)[this.key];
    if (generation !== undefined || Object.isExtensible(value)) {
      return generation;
    }
    return 0;
  }

  /** Gives `value` the generation `generation` unless it already has one. */
  public write(value: object, generation: number): void {
    if (this.read(value) !== undefined) return;
    Object.defineProperty(value, this.key, {
      configurable: false,
      enumerable: false,
      value: generation,
      writable: false,
    });
  }
}
