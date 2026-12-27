import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

import { createParallelTransforms } from '../adapter';
import { createTransformWorkerPool, TransformWorkerPool } from '../pool';
import {
  findNonTransferableOption,
  findNonTransferableOptions,
} from '../protocol';

const processorFile = resolve(
  __dirname,
  '..',
  '..',
  '__tests__',
  '__fixtures__',
  'test-css-processor.js'
);

describe('transform worker pool', () => {
  let root: string;
  let configFile: string;
  let pool: TransformWorkerPool;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wyw-worker-pool-'));
    configFile = join(root, 'wyw-in-js.config.cjs');
    // Function options reach workers through the config file.
    writeFileSync(
      configFile,
      `module.exports = {
        tagResolver: (source, tag) =>
          source === 'test-css-processor' && tag === 'css'
            ? ${JSON.stringify(processorFile)}
            : null,
      };\n`
    );
    pool = createTransformWorkerPool({ workers: 2 });
  });

  afterEach(async () => {
    await pool.dispose();
    rmSync(root, { force: true, recursive: true });
  });

  const createScope = () =>
    pool.createScope({
      asyncResolveKey: 'test:resolver',
      pluginOptions: { configFile },
      root,
    });

  it('transforms modules in worker threads', async () => {
    const scope = createScope();
    const resolved: string[] = [];
    const results = await Promise.all(
      ['a', 'b', 'c', 'd'].map((name) =>
        scope.transform({
          asyncResolve: async (what) => {
            resolved.push(what);
            return what === 'test-css-processor' ? processorFile : null;
          },
          code: [
            "import { css } from 'test-css-processor';",
            `export const ${name} = css\`color: red;\`;`,
          ].join('\n'),
          filename: join(root, `${name}.ts`),
        })
      )
    );

    results.forEach((result) => {
      expect(result.code).not.toContain('css`');
      expect(result.cssText).toContain('color:red');
    });
  });

  it('proxies module resolution to the calling thread', async () => {
    const scope = createScope();
    const tokens = join(root, 'tokens.ts');
    writeFileSync(tokens, "export const color = 'blue';\n");
    const requests: Array<[string, string]> = [];

    const result = await scope.transform({
      asyncResolve: async (what, importer) => {
        requests.push([what, importer]);
        if (what === 'test-css-processor') return processorFile;
        if (what === './tokens') return tokens;
        return null;
      },
      code: [
        "import { css } from 'test-css-processor';",
        "import { color } from './tokens';",
        'export const cls = css`color: ${color};`;',
      ].join('\n'),
      filename: join(root, 'entry.ts'),
    });

    expect(result.cssText).toContain('color:blue');
    expect(requests).toContainEqual(['./tokens', join(root, 'entry.ts')]);
  });

  it('rejects with the error raised in the worker', async () => {
    const scope = createScope();

    await expect(
      scope.transform({
        asyncResolve: async () => processorFile,
        code: [
          "import { css } from 'test-css-processor';",
          'export const broken = css`color: red;` +;',
        ].join('\n'),
        filename: join(root, 'broken.ts'),
      })
    ).rejects.toThrow();
  });

  it('returns roots without processors unchanged', async () => {
    const scope = createScope();
    const code = 'export const answer: number = 42;';

    const result = await scope.transform({
      asyncResolve: async () => null,
      code,
      filename: join(root, 'plain.ts'),
    });

    expect(result.code).toBe(code);
    expect(result.cssText).toBeUndefined();
  });

  it('reports a NODE_ENV fallback at most once per worker', async () => {
    const log = join(root, 'warnings.log');
    const workerFile = join(root, 'logging-worker.mjs');
    writeFileSync(
      workerFile,
      `import { appendFileSync } from 'node:fs';
      console.warn = (message) =>
        appendFileSync(${JSON.stringify(log)}, message + '\\n');
      await import(${JSON.stringify(
        pathToFileURL(resolve(__dirname, '..', 'worker.ts')).href
      )});\n`
    );
    const theme = join(root, 'theme.ts');
    writeFileSync(
      theme,
      `export const color = process.env.NODE_ENV === '${process.env.NODE_ENV}' ? 'red' : 'blue';`
    );
    const workers = 2;
    const loggingPool = new TransformWorkerPool({
      workerUrl: pathToFileURL(workerFile),
      workers,
    });
    try {
      const scope = loggingPool.createScope({
        asyncResolveKey: 'test:resolver',
        pluginOptions: { configFile },
        root,
      });
      const results = await Promise.all(
        ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
          scope.transform({
            asyncResolve: async (what) =>
              what === 'test-css-processor' ? processorFile : theme,
            code: [
              "import { css } from 'test-css-processor';",
              "import { color } from './theme';",
              `export const ${name} = css\`color: \${color};\`;`,
            ].join('\n'),
            filename: join(root, `${name}.ts`),
          })
        )
      );

      results.forEach(({ cssText }) => expect(cssText).toContain('color:blue'));
      const warnings = readFileSync(log, 'utf8').trim().split('\n');
      expect(new Set(warnings).size).toBe(1);
      expect(warnings[0]).toContain(`${theme}:1:22: `);
      expect(warnings.length).toBeLessThanOrEqual(workers);
    } finally {
      await loggingPool.dispose();
    }
  });

  it('runs transforms again after a worker runs out of memory', async () => {
    const smallPool = createTransformWorkerPool({ heapLimitMb: 8, workers: 1 });
    try {
      const scope = smallPool.createScope({
        asyncResolveKey: 'test:resolver',
        pluginOptions: { configFile },
        root,
      });
      const result = await scope.transform({
        asyncResolve: async () => processorFile,
        code: [
          "import { css } from 'test-css-processor';",
          'export const small = css`color: purple;`;',
        ].join('\n'),
        filename: join(root, 'small-heap.ts'),
      });

      expect(result.cssText).toContain('color:purple');
    } finally {
      await smallPool.dispose();
    }
  });

  it('fails jobs instead of respawning workers that cannot start', async () => {
    const workerFile = join(root, 'broken-worker.mjs');
    writeFileSync(workerFile, "throw new Error('cannot load');\n");
    const brokenPool = new TransformWorkerPool({
      workerUrl: pathToFileURL(workerFile),
      workers: 2,
    });
    const scope = brokenPool.createScope({
      asyncResolveKey: 'test:resolver',
      pluginOptions: { configFile },
      root,
    });
    const job = {
      asyncResolve: async () => null,
      code: 'export {}',
      filename: join(root, 'never.ts'),
    };

    await expect(scope.transform(job)).rejects.toThrow(
      'transform worker failed to start: cannot load'
    );
    await expect(scope.transform(job)).rejects.toThrow('failed to start');
    // The threads have ended by now, and their slots stay.
    await new Promise((settle) => {
      setTimeout(settle, 100);
    });
    expect(() => scope.dispose()).not.toThrow();
    await brokenPool.dispose();
  });

  it('finishes running jobs and rejects new ones after disposal', async () => {
    const scope = createScope();
    const running = scope.transform({
      asyncResolve: async () => processorFile,
      code: [
        "import { css } from 'test-css-processor';",
        'export const late = css`color: green;`;',
      ].join('\n'),
      filename: join(root, 'running.ts'),
    });
    const disposed = pool.dispose();

    expect(() =>
      scope.transform({
        asyncResolve: async () => null,
        code: 'export {}',
        filename: join(root, 'late.ts'),
      })
    ).toThrow('disposed');
    expect((await running).cssText).toContain('color:green');
    await disposed;
  });

  it('ends its workers without terminating them', async () => {
    const theme = join(root, 'theme.js');
    writeFileSync(theme, "export const color = ['r', 'e', 'd'].join('');\n");
    const { cssText } = await createScope().transform({
      asyncResolve: async (what) =>
        what === './theme' ? theme : processorFile,
      code: [
        "import { css } from 'test-css-processor';",
        "import { color } from './theme';",
        'export const box = css`color: ${color};`;',
      ].join('\n'),
      filename: join(root, 'box.ts'),
    });
    expect(cssText).toContain('color:red');

    const terminate = jest.spyOn(Worker.prototype, 'terminate');
    try {
      await pool.dispose();
      expect(terminate).not.toHaveBeenCalled();
    } finally {
      terminate.mockRestore();
    }
  });

  it('drops an answer that comes after the pool has closed', async () => {
    let requests = 0;
    let answer: (id: string) => void = () => {};
    const lateAnswer = new Promise<string>((settle) => {
      answer = settle;
    });
    const transformed = createScope().transform({
      asyncResolve: async (what) => {
        if (what === './missing') throw new Error('cannot resolve');
        if (what !== './late') return processorFile;
        requests += 1;
        return requests === 1 ? join(root, 'late.js') : lateAnswer;
      },
      code: [
        "import { css } from 'test-css-processor';",
        "import { a } from './missing';",
        "import { b } from './late';",
        'export const box = css`color: ${a}${b};`;',
      ].join('\n'),
      filename: join(root, 'box.ts'),
    });
    writeFileSync(join(root, 'late.js'), "export const b = ['b'].join('');\n");

    await expect(transformed).rejects.toThrow("module './missing'");
    expect(requests).toBe(2);
    await pool.dispose();
    answer(join(root, 'late.js'));
    // An error while the answer is posted would be an unhandled rejection.
    await new Promise((settle) => {
      setTimeout(settle, 20);
    });
  });
});

describe('createParallelTransforms', () => {
  const config = (pluginOptions: Record<string, unknown>) => () => ({
    asyncResolveKey: 'test:resolver',
    pluginOptions,
    root: tmpdir(),
  });

  it('is disabled unless requested', () => {
    expect(createParallelTransforms({ parallel: false })).toBeNull();
    expect(createParallelTransforms({ parallel: 0 })).toBeNull();
  });

  it('reports adapter reasons to stay on the calling thread', () => {
    const onFallback = jest.fn();

    expect(
      createParallelTransforms({
        onFallback,
        parallel: true,
        unsupported: 'the debug option is set',
      })
    ).toBeNull();
    expect(onFallback).toHaveBeenCalledWith(
      'Transforms run on the main thread because the debug option is set.'
    );
  });

  it('keeps scopes with function options on the calling thread', async () => {
    const onFallback = jest.fn();
    const parallel = createParallelTransforms({ onFallback, parallel: 1 })!;
    const options = { classNameSlug: () => 'slug' };

    expect(parallel.scope('client', config(options))).toBeNull();
    expect(parallel.scope('ssr', config(options))).toBeNull();
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback.mock.calls[0][0]).toContain('`classNameSlug`');
    await parallel.dispose();
  });

  it('names every function option in one fallback message', async () => {
    const onFallback = jest.fn();
    const parallel = createParallelTransforms({ onFallback, parallel: 1 })!;

    expect(
      parallel.scope(
        'client',
        config({
          classNameSlug: () => 'slug',
          tagResolver: () => null,
        })
      )
    ).toBeNull();
    expect(onFallback).toHaveBeenCalledWith(
      'Transforms run on the main thread because the `classNameSlug` and `tagResolver` options cannot be passed to a worker thread; define them in a wyw-in-js config file instead.'
    );
    await parallel.dispose();
  });

  it('names the first five options and counts the rest', async () => {
    const onFallback = jest.fn();
    const parallel = createParallelTransforms({ onFallback, parallel: 1 })!;
    const window = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`method${index}`, () => index])
    );

    expect(
      parallel.scope('client', config({ eval: { globals: { window } } }))
    ).toBeNull();
    expect(onFallback).toHaveBeenCalledWith(
      'Transforms run on the main thread because the `eval.globals.window.method0`, `eval.globals.window.method1`, `eval.globals.window.method2`, `eval.globals.window.method3`, `eval.globals.window.method4` and 25 more options cannot be passed to a worker thread; define them in a wyw-in-js config file instead.'
    );
    await parallel.dispose();
  });

  it('does not send adapter options to a config file', async () => {
    const onFallback = jest.fn();
    const parallel = createParallelTransforms({ onFallback, parallel: 1 })!;

    expect(
      parallel.scope('client', () => ({
        ...config({ classNameSlug: () => 'slug' })(),
        preprocessor: () => '',
      }))
    ).toBeNull();
    expect(onFallback).toHaveBeenCalledWith(
      'Transforms run on the main thread because the `classNameSlug` option cannot be passed to a worker thread; define it in a wyw-in-js config file instead. The `preprocessor` option cannot be passed to a worker thread either.'
    );
    await parallel.dispose();
  });

  it('creates one worker scope per key', async () => {
    const parallel = createParallelTransforms({ parallel: 1 })!;
    const scope = parallel.scope('client', config({ displayName: true }));

    expect(scope).not.toBeNull();
    expect(parallel.scope('client', config({ displayName: false }))).toBe(
      scope
    );
    expect(parallel.scope('ssr', config({}))).not.toBe(scope);
    await parallel.dispose();
  });
});

describe('findNonTransferableOption', () => {
  it('reports the first function-valued option', () => {
    expect(
      findNonTransferableOption({
        displayName: true,
        eval: { globals: { fn: () => 1 } },
      })
    ).toBe('eval.globals.fn');
  });

  it('lists every function-valued option', () => {
    expect(
      findNonTransferableOptions({
        classNameSlug: () => 'slug',
        eval: { globals: { fn: () => 1 } },
        rules: [{ action: () => null, test: /x/ }],
      })
    ).toEqual(['classNameSlug', 'eval.globals.fn', 'rules[0].action']);
  });

  it('follows cyclic options once', () => {
    const window: Record<string, unknown> = { name: 'stub' };
    window.self = window;

    expect(
      findNonTransferableOptions({
        eval: { globals: { window } },
        tagResolver: () => null,
      })
    ).toEqual(['tagResolver']);
  });

  it('walks a shared object once', () => {
    let node: Record<string, unknown> = { fn: () => 1 };
    for (let level = 0; level < 40; level += 1) {
      node = { a: node, b: node };
    }

    expect(findNonTransferableOptions(node)).toEqual([`${'a.'.repeat(40)}fn`]);
  });

  it('accepts plain data and regular expressions', () => {
    expect(
      findNonTransferableOption({
        classNameSlug: '[name]',
        features: { happyDOM: false },
        ignore: /node_modules/,
        importOverrides: { react: { mock: './react.ts' } },
      })
    ).toBeNull();
  });
});
