// Starts a Vite dev server in middleware mode with a polling file watcher and
// the wyw-in-js plugin (and the given plugin options), requests the given
// modules of the working directory, reads the CSS that the plugin serves for
// each of them, then applies the given file edits one at a time and requests
// the modules again after each one, as a browser does after a hot update. It
// prints the CSS of every round and how many eval runner processes of this
// process are alive after the last one. With `themeIdSuffix`, a plugin of the
// project resolves `./theme` to `<dir>/theme.js<suffix>`. The tests run it in
// its own process, like the dev-server-close fixture.
import { execFileSync } from 'child_process';
import { writeFileSync } from 'fs';
import path from 'path';

import { createServer } from 'vite';
import type { Plugin } from 'vite';

import wywInJS from '../../index';

type Edit = { content: string; file: string };

type Request = { css: string; ssr?: boolean; url: string };

type Scenario = {
  edits?: Edit[];
  options?: Record<string, unknown>;
  requests: Request[];
  themeIdSuffix?: string;
};

// Lets Vite handle the change event of the watcher before the next request.
const SETTLE_MS = 300;
const CHANGE_TIMEOUT_MS = 10_000;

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

const run = async () => {
  // Idle transform workers are unref'd: without a handle of its own the
  // process could end while it awaits their disposal.
  const keepAlive = setInterval(() => {}, 1_000);
  const scenario: Scenario = JSON.parse(process.argv[2] ?? '{}');
  const root = process.cwd();
  const plugins: Plugin[] = [];

  const { themeIdSuffix } = scenario;
  if (themeIdSuffix) {
    plugins.push({
      name: 'theme-id-suffix',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source !== './theme' || !importer) return null;
        return path.join(path.dirname(importer), `theme.js${themeIdSuffix}`);
      },
    });
  }

  plugins.push(
    wywInJS({
      configFile: path.join(root, 'wyw-in-js.config.cjs'),
      ...scenario.options,
    })
  );

  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      middlewareMode: true,
      ws: false,
      watch: { interval: 50, usePolling: true },
    },
    plugins,
  });

  const rounds: string[][] = [];
  let runners = 0;
  let error: string | null = null;

  const requestAll = async () => {
    const round: string[] = [];
    for (const request of scenario.requests) {
      const ssr = Boolean(request.ssr);
      // eslint-disable-next-line no-await-in-loop
      await server.transformRequest(request.url, { ssr });
      // eslint-disable-next-line no-await-in-loop
      const loaded = await server.pluginContainer.load(
        path.join(root, request.css),
        { ssr }
      );
      const css = typeof loaded === 'string' ? loaded : loaded?.code;
      round.push((css ?? '').replace(/\s/g, ''));
    }

    rounds.push(round);
  };

  const changed = (file: string) =>
    new Promise<boolean>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onChange = (changedFile: string) => {
        if (path.resolve(changedFile) !== file) return;
        clearTimeout(timer);
        server.watcher.off('change', onChange);
        resolve(true);
      };
      timer = setTimeout(() => {
        server.watcher.off('change', onChange);
        resolve(false);
      }, CHANGE_TIMEOUT_MS);
      server.watcher.on('change', onChange);
    });

  try {
    await requestAll();
    // Lets the watcher take its first snapshot of the files it watches.
    await sleep(SETTLE_MS);

    for (const edit of scenario.edits ?? []) {
      const file = path.join(root, edit.file);
      const seen = changed(file);
      writeFileSync(file, edit.content);
      // eslint-disable-next-line no-await-in-loop
      if (!(await seen)) {
        error = `timed out waiting for a change of ${edit.file}`;
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      await sleep(SETTLE_MS);
      // eslint-disable-next-line no-await-in-loop
      await requestAll();
    }

    runners = evalRunners();
  } finally {
    await server.close();
  }

  clearInterval(keepAlive);
  process.stdout.write(
    JSON.stringify({ error, rounds, runners }),
    // An eval runner left behind keeps the process alive: end it here.
    () => process.exit(0)
  );
};

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error), () => process.exit(1));
});
