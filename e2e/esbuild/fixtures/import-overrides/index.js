import { css } from '@wyw-in-js/template-tag-syntax';

import { color } from './theme.js';

// The mock of ./theme.js is the `#theme` import of this package, which only
// resolves from a file of the package.
export const className = css`
  color: ${color};
`;
