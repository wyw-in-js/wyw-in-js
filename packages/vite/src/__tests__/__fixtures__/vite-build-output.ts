// Runs `vite build` for the given entries of the working directory with the
// wyw-in-js plugin (and the given plugin options) and prints what the build
// hands to its caller: the emitted CSS assets, the warnings that reach
// `onwarn`, the build error, and how many eval runner processes of this
// process are alive while a module is transformed and after every build. With
// `watch`, it runs `vite build --watch`, applies the given file edits one per
// rebuild and also counts the eval runners after the watcher is closed. The
// tests run it in its own process: `jest.mock` in bun is process-wide, so the
// vite and transform mocks of other test files in this package would otherwise
// reach the plugin.
import { execFileSync } from 'child_process';
import { writeFileSync } from 'fs';
import path from 'path';

import { build } from 'vite';
import type { Plugin, Rollup } from 'vite';

import wywInJS from '../../index';

type Edit = { content: string; file: string };

type Scenario = {
  input: string[];
  options?: Record<string, unknown>;
  watch?: { edits: Edit[] };
};

type Asset = { fileName: string; source: string };

type Warning = {
  id?: string;
  loc?: { column: number; file?: string; line: number };
  message: string;
  plugin?: string;
  pluginCode?: unknown;
};

type BuildReport = { assets: Asset[]; runnersAfter: number };

// Lets the watcher take its first snapshot of newly watched files.
const SETTLE_MS = 300;
const REBUILD_TIMEOUT_MS = 10_000;
const EXIT_WAIT_MS = 5_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const evalRunners = (): number =>
  execFileSync('ps', ['-A', '-o', 'ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter(
      (line) =>
        line.includes('eval/runner') &&
        line.trim().split(/\s+/)[0] === String(process.pid)
    ).length;

// An eval runner may take a moment to exit after it is disposed.
const evalRunnersAfterExit = async (): Promise<number> => {
  let count = evalRunners();
  for (let waited = 0; count > 0 && waited < EXIT_WAIT_MS; waited += 100) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(100);
    count = evalRunners();
  }

  return count;
};

const cssAssets = (
  items: Iterable<Rollup.OutputAsset | Rollup.OutputChunk>
): Asset[] =>
  Array.from(items)
    .filter(
      (item): item is Rollup.OutputAsset =>
        item.type === 'asset' && item.fileName.endsWith('.css')
    )
    .map((item) => ({ fileName: item.fileName, source: String(item.source) }))
    .sort((a, b) => a.fileName.localeCompare(b.fileName));

const run = async () => {
  // Idle transform workers are unref'd: without a handle of its own the
  // process could end while it awaits their disposal.
  const keepAlive = setInterval(() => {}, 1_000);
  const scenario: Scenario = JSON.parse(process.argv[2] ?? '{}');
  const root = process.cwd();
  const entries = scenario.input.map((file) => path.join(root, file));
  const builds: BuildReport[] = [];
  const warnings: Warning[] = [];
  let assets: Asset[] = [];
  let error: string | null = null;
  let runnersDuring = 0;
  let runnersAfterClose: number | null = null;

  const observe: Plugin = {
    name: 'observe-build',
    enforce: 'post',
    transform(_code, id) {
      if (entries.includes(id.split('?', 1)[0])) {
        runnersDuring = Math.max(runnersDuring, evalRunners());
      }
    },
    generateBundle(_options, bundle) {
      assets = cssAssets(Object.values(bundle));
    },
  };

  const output = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      wywInJS({
        configFile: path.join(root, 'wyw-in-js.config.cjs'),
        ...scenario.options,
      }),
      observe,
    ],
    build: {
      minify: false,
      outDir: path.join(root, 'dist'),
      write: false,
      rollupOptions: {
        input: entries,
        onwarn(warning) {
          warnings.push({
            id: warning.id,
            loc: warning.loc,
            message: warning.message,
            plugin: warning.plugin,
            pluginCode: warning.pluginCode,
          });
        },
      },
      watch: scenario.watch
        ? { chokidar: { interval: 50, usePolling: true } }
        : null,
    },
  }).catch((reason: unknown) => {
    error = String((reason as Error)?.message ?? reason);
    return null;
  });

  if (!scenario.watch) {
    if (output) {
      builds.push({ assets, runnersAfter: await evalRunnersAfterExit() });
    }
  } else if (output) {
    const watcher = output as Rollup.RollupWatcher;
    const { edits } = scenario.watch;
    let notify: ((event: Rollup.RollupWatcherEvent) => void) | undefined;

    const nextBuild = () =>
      new Promise<Rollup.RollupWatcherEvent | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), REBUILD_TIMEOUT_MS);
        notify = (event) => {
          clearTimeout(timer);
          resolve(event);
        };
      });

    watcher.on('event', (event) => {
      if (event.code === 'BUNDLE_END' || event.code === 'ERROR') {
        notify?.(event);
      }
    });

    let pending = nextBuild();
    try {
      for (let index = 0; index <= edits.length; index += 1) {
        // eslint-disable-next-line no-await-in-loop
        const event = await pending;
        if (!event) {
          error = 'timed out waiting for a rebuild';
          break;
        }

        if (event.code === 'ERROR') {
          error = String(event.error?.message ?? event.error);
          break;
        }

        if (event.code === 'BUNDLE_END') {
          // eslint-disable-next-line no-await-in-loop
          await event.result.close();
          builds.push({
            assets,
            // eslint-disable-next-line no-await-in-loop
            runnersAfter: await evalRunnersAfterExit(),
          });
        }

        const edit = edits[index];
        if (edit) {
          // eslint-disable-next-line no-await-in-loop
          await sleep(SETTLE_MS);
          pending = nextBuild();
          writeFileSync(path.join(root, edit.file), edit.content);
        }
      }
    } finally {
      await watcher.close();
    }

    runnersAfterClose = await evalRunnersAfterExit();
  }

  clearInterval(keepAlive);
  process.stdout.write(
    JSON.stringify({
      builds,
      error,
      runnersAfterClose,
      runnersDuring,
      warnings,
    }),
    // An eval runner left behind keeps the process alive: end it here.
    () => process.exit(0)
  );
};

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error), () => process.exit(1));
});
