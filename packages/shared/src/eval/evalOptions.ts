import type { EvalOptionsV2 } from '../options/types';

/**
 * Defaults for the eval options that are read without `loadWywOptions`
 * (tests, direct `transform` callers, the eval runner before its first INIT).
 * `loadWywOptions` spreads the same values, so a missing option, or one set to
 * `undefined`, means the same thing on every path.
 *
 * @internal Shared by `@wyw-in-js/transform` and its eval runner.
 */
export const DEFAULT_EVAL_OPTIONS: Readonly<
  Required<Pick<EvalOptionsV2, 'errors' | 'require' | 'resolver'>>
> = {
  errors: 'strict',
  require: 'warn-and-run',
  resolver: 'bundler',
};
