import { css } from '@wyw-in-js/template-tag-syntax';

const Theme = { color: 'blue' };

export const typeOnlyImportClass = css`
  color: ${Theme.color};
`;

import type Theme from './type-only-theme';
