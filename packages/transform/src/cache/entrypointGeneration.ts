/**
 * The key of the generations on an entrypoint value. It is the same in every
 * graph, so values of every cache keep one shape.
 */
const generationKey = Symbol('wyw-in-js entrypoint generations');

type WithGenerations = { [generationKey]?: Map<EntrypointGenerations, number> };

/**
 * The generations of entrypoint values in one module graph. The generation of
 * a value is the clock of that graph when the value was created, or, for a
 * value created outside the pipeline, when the graph first published it. It
 * lives on the value itself, so a value carries it wherever the graph
 * publishes it, and a value published in two graphs has one generation in
 * each of them.
 */
export class EntrypointGenerations {
  /**
   * The generation of `value` in this graph, if it has one. A value that
   * cannot take a property counts as the oldest generation, 0: the graph then
   * finds it stale after any change in its closure, never current after one.
   */
  public read(value: unknown): number | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const generation = (value as WithGenerations)[generationKey]?.get(this);
    if (generation !== undefined || Object.isExtensible(value)) {
      return generation;
    }
    return 0;
  }

  /** Gives `value` the generation `generation` unless it already has one. */
  public write(value: object, generation: number): void {
    if (this.read(value) !== undefined) return;
    let generations = (value as WithGenerations)[generationKey];
    if (!generations) {
      generations = new Map();
      Object.defineProperty(value, generationKey, {
        configurable: false,
        enumerable: false,
        value: generations,
        writable: false,
      });
    }
    generations.set(this, generation);
  }
}
