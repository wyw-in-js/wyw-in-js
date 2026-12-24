import { css } from '@wyw-in-js/template-tag-syntax';

export const nested = css`
  :global(.chip) {
    color: blue;
    &:hover {
      color: red;
    }
    & .icon {
      opacity: 0.5;
    }
  }
`;

export const globals = css`
  :global() {
    .chip {
      margin-left: 8px;
      :dir(rtl) & {
        margin-left: 0;
        margin-right: 8px;
      }
    }
  }
`;

export const joined = css`
  :global(.tab)::before {
    content: none;
  }
  :global(.dark) & {
    color: white;
  }
  :global(.page-ready) :global(.panel) {
    display: none;
  }
  & :global(.light) {
    color: black;
    &:hover {
      color: gray;
    }
  }
`;
