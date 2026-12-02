// Bundles src/index.js of the working directory with the wyw-in-js plugin and
// an `onwarn` that records every message and then throws, as `onwarn` does
// when it turns warnings into errors. It prints, as JSON, the messages that
// reached `onwarn` and the error of the build. The test runs it in its own
// process: `jest.mock` in bun is process-wide.
//
// The argument is the JSON of the plugin options, without `configFile`: the
// project's `wyw-in-js.config.cjs` is used.
import path from 'path';

import { rollup } from 'rollup';

import wywInJS from '../../index';

type Report = {
  error: string | null;
  warnings: string[];
};

const PROCESSORS = 'wyw-test-processors';

const ONWARN_ERROR = 'onwarn rejects the warning';

const run = async () => {
  const options = JSON.parse(process.argv[2] ?? '{}');
  const root = process.cwd();
  const report: Report = { error: null, warnings: [] };

  try {
    const bundle = await rollup({
      input: path.join(root, 'src', 'index.js'),
      external: [PROCESSORS],
      onwarn(warning) {
        report.warnings.push(warning.message);
        throw new Error(ONWARN_ERROR);
      },
      plugins: [
        wywInJS({
          configFile: path.join(root, 'wyw-in-js.config.cjs'),
          ...options,
        }),
      ],
    });
    await bundle.close();
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  }

  process.stdout.write(JSON.stringify(report));
};

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error));
  process.exitCode = 1;
});
