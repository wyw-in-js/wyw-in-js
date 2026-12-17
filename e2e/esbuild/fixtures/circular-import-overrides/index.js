import { css } from '@wyw-in-js/template-tag-syntax';

import { value } from './value.js';

export function lang() {}

// Evaluating the class needs ./value.js, which imports `lang` back from this
// file.
export const className = css`
  color: ${value};
`;
