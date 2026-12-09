/**
 * The generation of an entrypoint value: the clock of the module graph when
 * the value was created, or, for a value created outside the pipeline, when
 * the cache first published it. It lives on the value itself, under a key that
 * only this module knows, so a value carries it wherever it is published.
 */
const generationKey = Symbol('wyw-in-js entrypoint generation');

type WithGeneration = { [generationKey]?: number };

/** The generation of `value`, if it has one. */
export const readEntrypointGeneration = (value: unknown): number | undefined =>
  value !== null && typeof value === 'object'
    ? (value as WithGeneration)[generationKey]
    : undefined;

/**
 * Gives `value` the generation `generation` unless it already has one. A value
 * that cannot take a property counts as the oldest generation, 0: the graph
 * then finds it stale after any change in its closure, never current after one.
 */
export const writeEntrypointGeneration = (
  value: object,
  generation: number
): void => {
  if (readEntrypointGeneration(value) !== undefined) return;
  if (!Object.isExtensible(value)) return;
  Object.defineProperty(value, generationKey, {
    configurable: false,
    enumerable: false,
    value: generation,
    writable: false,
  });
};
