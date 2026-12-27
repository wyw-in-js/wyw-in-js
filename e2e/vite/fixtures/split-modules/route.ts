import { css } from '@wyw-in-js/template-tag-syntax';
import { badge } from './badge';
import { accent } from './theme';

export const shell = css`
  color: teal;
`;

const page = css`
  color: ${accent};
`;

const failure = css`
  color: crimson;
`;

export const loadPage = async () => [page, badge];
export const loadFailure = async () => failure;
