// Runs builds of src/index.js of the working directory with one instance of
// the wyw-in-js plugin and prints a report of each build as JSON. The test
// runs it in its own process: `jest.mock` in bun is process-wide, so the
// transform mock of other test files in this package would otherwise reach
// the plugin.
//
// The argument is JSON: `{ builds, concurrent, runnerExitTimeout }`.
// - `builds`: how many builds to run (default 1);
// - `concurrent`: start them all at once instead of one after another;
// - `runnerExitTimeout`: after each build of a sequence, wait up to this many
//   ms for the eval runner whose pid the CSS of the build reports (`--pid`)
//   to exit, and report whether it did.
import path from 'path';

import wywInJS from '../../index';

type Options = {
  builds?: number;
  concurrent?: boolean;
  runnerExitTimeout?: number;
};

type BuildReport = {
  css: string;
  js: string;
  runnerExited?: boolean;
};

const PROCESSORS = 'wyw-test-processors';

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

const exitsWithin = async (pid: number, timeout: number): Promise<boolean> => {
  const startedAt = Date.now();
  while (isProcessAlive(pid)) {
    if (Date.now() - startedAt > timeout) {
      return false;
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }

  return true;
};

const readRunnerPid = (css: string): number => {
  const match = /--pid:\s*(\d+);/.exec(css);
  if (!match) {
    throw new Error(`No runner pid in ${JSON.stringify(css)}`);
  }

  return Number(match[1]);
};

const run = async () => {
  const options: Options = JSON.parse(process.argv[2] ?? '{}');
  const root = process.cwd();
  const plugin = wywInJS({
    configFile: path.join(root, 'wyw-in-js.config.cjs'),
  });

  const build = async (): Promise<BuildReport> => {
    const result = await Bun.build({
      entrypoints: [path.join(root, 'src', 'index.js')],
      external: [PROCESSORS],
      plugins: [plugin],
    });

    if (!result.success) {
      throw new AggregateError(result.logs, 'Bun.build failed');
    }

    const textOf = async (extension: string) =>
      (
        await Promise.all(
          result.outputs
            .filter((output) => output.path.endsWith(extension))
            .map((output) => output.text())
        )
      ).join('');

    return { css: await textOf('.css'), js: await textOf('.js') };
  };

  // Bun.build does not keep the process alive while the plugin waits for an
  // idle (unref'd) worker thread: hold it open until the builds are done.
  const keepAlive = setInterval(() => {}, 1_000);
  const reports: BuildReport[] = [];
  try {
    const count = options.builds ?? 1;
    if (options.concurrent) {
      reports.push(
        ...(await Promise.all(Array.from({ length: count }, () => build())))
      );
    } else {
      for (let index = 0; index < count; index += 1) {
        // eslint-disable-next-line no-await-in-loop
        const report = await build();
        if (options.runnerExitTimeout !== undefined) {
          // eslint-disable-next-line no-await-in-loop
          report.runnerExited = await exitsWithin(
            readRunnerPid(report.css),
            options.runnerExitTimeout
          );
        }

        reports.push(report);
      }
    }
  } finally {
    clearInterval(keepAlive);
  }

  process.stdout.write(JSON.stringify(reports), () => {
    // An eval runner that outlived its build must not keep this process.
    process.exit(0);
  });
};

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error), () => {
    process.exit(1);
  });
});
