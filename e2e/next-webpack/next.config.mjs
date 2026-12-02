import { withWyw } from '@wyw-in-js/nextjs';

export default withWyw({
  reactStrictMode: true,
  // Keep the result of the suite independent of who runs it: no advisory
  // check that fails the build under a coding agent, no AGENTS.md written
  // into the app.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
});
