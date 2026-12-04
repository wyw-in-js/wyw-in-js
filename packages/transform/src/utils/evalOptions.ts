import {
  DEFAULT_EVAL_OPTIONS,
  type EvalOptionsV2,
  type StrictOptions,
} from '@wyw-in-js/shared';

import { omitUndefined } from './omitUndefined';

export { DEFAULT_EVAL_OPTIONS } from '@wyw-in-js/shared';

export const getEvalOptions = (services: {
  options: { pluginOptions: Pick<StrictOptions, 'eval'> };
}): EvalOptionsV2 => ({
  ...DEFAULT_EVAL_OPTIONS,
  ...omitUndefined(services.options.pluginOptions.eval),
});
