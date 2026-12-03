import { createHostSession } from '../index';

import type {
  EngineHost,
  EngineResult,
  HostEngine,
  HostFile,
  HostWarning,
} from './types';

type CallContext = { name: string };

type Received = { context: CallContext | undefined; warning: HostWarning };

/**
 * What the test engine does for one call: the messages it reports through
 * `host.warn` during the call, then its answer or its error.
 */
type Script = {
  error?: Error;
  warnings: readonly string[];
};

const ROOT = '/project';
const file = (name: string): HostFile => ({
  code: `export const ${name} = 1;\n`,
  filename: `${ROOT}/src/${name}.js`,
});

const answer = (code: string): EngineResult => ({
  optionSources: [],
  result: { code, cssText: '.a{color:red;}\n' },
  salt: 'test-salt',
});

/**
 * An engine behind the seam of the session: it runs no pipeline, keeps the
 * host the session opened it with, and answers every call from `scripts`, by
 * the filename of the call.
 */
const createScriptedEngine = (scripts: Readonly<Record<string, Script>>) => {
  let host: EngineHost | null = null;
  let lastCallId: number | null = null;

  const engine: HostEngine = {
    open(_scope, engineHost) {
      host = engineHost;
      return {
        key: 'scripted:1',
        close: async () => undefined,
        invalidate() {},
        async transform(callId, hostFile) {
          lastCallId = callId;
          const script = scripts[hostFile.filename];
          if (!script) {
            throw new Error(`No script for ${hostFile.filename}`);
          }

          script.warnings.forEach((message) =>
            engineHost.warn(callId, message)
          );
          // Settle asynchronously, the way a real pipeline does.
          await Promise.resolve();
          if (script.error) {
            throw script.error;
          }

          return answer(hostFile.code);
        },
      };
    },
    release: async () => undefined,
  };

  return {
    engine,
    /** The id of the last call the session sent to the engine. */
    get lastCallId() {
      return lastCallId;
    },
    /** Reports a warning through the host, as work that outlived a call does. */
    warn(callId: number | null, message: string) {
      if (!host) {
        throw new Error('The session has not opened the engine');
      }

      host.warn(callId, message);
    },
  };
};

const openSession = (scripts: Readonly<Record<string, Script>>) => {
  const received: Received[] = [];
  const scripted = createScriptedEngine(scripts);
  const session = createHostSession<CallContext>({
    bundler: { resolve: async () => null, root: ROOT },
    engine: scripted.engine,
    onWarning: (warning: HostWarning, context?: CallContext) => {
      received.push({ context, warning });
    },
  });

  return { received, scripted, session };
};

describe('host session warnings outside a settled output', () => {
  it('reports the warnings of a rejected call through onWarning with the context of the call', async () => {
    const failing = file('failing');
    const error = new Error('evaluation failed');
    const { received, session } = openSession({
      [failing.filename]: {
        error,
        warnings: ['first line of the runner', 'second line of the runner'],
      },
    });
    const context = { name: 'failing call' };

    try {
      await expect(session.transform(failing, context)).rejects.toBe(error);

      expect(received).toEqual([
        {
          context,
          warning: {
            filename: failing.filename,
            message: 'first line of the runner',
            severity: 'warning',
            source: 'pipeline',
          },
        },
        {
          context,
          warning: {
            filename: failing.filename,
            message: 'second line of the runner',
            severity: 'warning',
            source: 'pipeline',
          },
        },
      ]);
    } finally {
      await session.close();
    }
  });

  it('gives a warning after its call the context of the last settled call', async () => {
    const settled = file('settled');
    const { received, scripted, session } = openSession({
      [settled.filename]: { warnings: [] },
    });
    const context = { name: 'settled call' };

    try {
      await session.transform(settled, context);
      scripted.warn(scripted.lastCallId, 'late line of the runner');

      expect(received).toEqual([
        {
          context,
          warning: {
            filename: null,
            message: 'late line of the runner',
            severity: 'warning',
            source: 'pipeline',
          },
        },
      ]);
    } finally {
      await session.close();
    }
  });

  it('gives a warning before the first call no context', async () => {
    const { received, scripted, session } = openSession({});

    try {
      scripted.warn(null, 'early line of the runner');

      expect(received).toEqual([
        {
          context: undefined,
          warning: {
            filename: null,
            message: 'early line of the runner',
            severity: 'warning',
            source: 'pipeline',
          },
        },
      ]);
    } finally {
      await session.close();
    }
  });

  it('reports the warnings of a settled call only in its output', async () => {
    const passing = file('passing');
    const { received, session } = openSession({
      [passing.filename]: { warnings: ['line of a passing call'] },
    });

    try {
      const output = await session.transform(passing, {
        name: 'passing call',
      });

      expect(output.warnings).toEqual([
        {
          filename: passing.filename,
          message: 'line of a passing call',
          severity: 'warning',
          source: 'pipeline',
        },
      ]);
      expect(received).toEqual([]);
    } finally {
      await session.close();
    }
  });
});
