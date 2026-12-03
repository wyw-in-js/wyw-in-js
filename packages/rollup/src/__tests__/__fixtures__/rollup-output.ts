// Bundles src/index.js of the working directory with the wyw-in-js plugin and
// prints, as JSON, the output code, the emitted CSS modules, the messages that
// reached `onwarn` and the error of the build, if any. The test runs it in its
// own process: `jest.mock` in bun is process-wide, so the transform mock of
// other test files in this package would otherwise reach the plugin.
//
// The argument is the JSON of the plugin options, without `configFile`: the
// project's `wyw-in-js.config.cjs` is used.
import path from 'path';

import { rollup } from 'rollup';

import wywInJS from '../../index';

type Report = {
  code: string | null;
  css: string[];
  error: string | null;
  warnings: string[];
};

const PROCESSORS = 'wyw-test-processors';

const run = async () => {
  const options = JSON.parse(process.argv[2] ?? '{}');
  const root = process.cwd();
  const report: Report = { code: null, css: [], error: null, warnings: [] };

  try {
    const bundle = await rollup({
      input: path.join(root, 'src', 'index.js'),
      external: [PROCESSORS],
      onwarn(warning) {
        report.warnings.push(warning.message);
      },
      plugins: [
        wywInJS({
          configFile: path.join(root, 'wyw-in-js.config.cjs'),
          ...options,
        }),
        {
          name: 'capture-css',
          transform(code, id) {
            if (!id.endsWith('.css')) return null;
            report.css.push(code);
            return { code: 'export {};', map: null };
          },
        },
      ],
    });

    try {
      const { output } = await bundle.generate({ format: 'esm' });
      report.code = output[0].code;
    } finally {
      await bundle.close();
    }
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  }

  process.stdout.write(JSON.stringify(report));
};

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error));
  process.exitCode = 1;
});
