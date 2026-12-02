/**
 * A test double of the host session of `@wyw-in-js/transform`: the seam the
 * plugin calls. It runs no pipeline: each call gets the output its test
 * answers, and an answer may call the callbacks the plugin gave the session
 * (`bundler.resolve`, `bundler.load`, `onWarning`) the way the engine does.
 * It keeps no record of its sessions and calls: a test checks what the plugin
 * gives Rollup. Like the real session, a closed one rejects every call.
 *
 * `jest.mock` in bun applies to the whole test process, and the first factory
 * of a module fixes its export names, so every file of this package mocks
 * `@wyw-in-js/transform` through `mockTransformModule`: the real exports with
 * `createHostSession` replaced.
 */
import type {
  HostCss,
  HostFile,
  HostOutput,
  HostSession,
  HostSessionInput,
} from '@wyw-in-js/transform';

export type FakeCall = {
  context: any;
  file: HostFile;
  input: HostSessionInput<any>;
};

/** What a call returns; the rest of the output is the input, unchanged. */
export type Answer = (call: FakeCall) => Promise<Partial<HostOutput>>;

export type FakeHostSessions = {
  /** Answers the calls that `answerOnce` did not take. */
  answer: Answer;
  /** Answers the next call; queued answers go first, in order. */
  answerOnce(answer: Answer): void;
  createHostSession(input: HostSessionInput<any>): HostSession<any>;
  reset(): void;
};

const unchanged = async (): Promise<Partial<HostOutput>> => ({});

export const toOutput = (
  file: HostFile,
  answer: Partial<HostOutput>
): HostOutput => ({
  changed: false,
  code: file.code,
  css: null,
  dependencies: [],
  map: null,
  metadata: null,
  unresolved: [],
  warnings: [],
  ...answer,
});

/** A stylesheet of an output. */
export const css = (text: string): HostCss => ({
  map: null,
  suggestedId: 'suggested.wyw-in-js.css',
  text,
});

export const createFakeHostSessions = (): FakeHostSessions => {
  const queued: Answer[] = [];

  const fake: FakeHostSessions = {
    answer: unchanged,
    answerOnce(answer) {
      queued.push(answer);
    },
    createHostSession(input) {
      let closed = false;

      return {
        async close() {
          closed = true;
        },
        invalidate: () => [],
        async transform(file, context) {
          if (closed) {
            throw new Error('[wyw-in-js] The host session is closed');
          }

          const answer = queued.shift() ?? fake.answer;
          return toOutput(file, await answer({ context, file, input }));
        },
      };
    },
    reset() {
      queued.length = 0;
      fake.answer = unchanged;
    },
  };

  return fake;
};

/** The factory of a `jest.mock('@wyw-in-js/transform')` of this package. */
export const mockTransformModule = (
  actual: object,
  fake: FakeHostSessions
) => ({
  __esModule: true,
  ...actual,
  createHostSession: (input: HostSessionInput<any>) =>
    fake.createHostSession(input),
});
