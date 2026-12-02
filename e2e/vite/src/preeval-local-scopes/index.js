import { css } from '@wyw-in-js/template-tag-syntax';

// The eval runner defines the browser globals, so these values come from the
// local bindings only when the removal of browser code before evaluation
// keeps them. Plain JavaScript keeps esbuild out of the way.

let caught = 'none';
try {
  throw { innerWidth: 12 };
} catch (window) {
  caught = `${window.innerWidth}px`;
}

const hoisted = (() => {
  {
    var window = { innerWidth: 14 };
  }
  return `${window.innerWidth}px`;
})();

export const scopes = css`
  --catch-window: ${caught};
  --hoisted-window: ${hoisted};
`;
