import { css } from '@wyw-in-js/template-tag-syntax';

export const started = [];

/* @__NO_SIDE_EFFECTS__ */
function size() {
  return '4px';
}

function start() {
  started.push('function');
}

start();

/* @__PURE__ */
const gap = '6px';

started.push('call');

// Only the styles need size and gap. Their comments must not mark start and
// the call of push: the bundler would drop both calls.
export const root = css`
  width: ${size()};
  gap: ${gap};
`;
