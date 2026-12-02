/**
 * A test double of the host session of `@wyw-in-js/transform`: the seam the
 * plugin calls. It runs no pipeline: each call gets the output its test
 * answers, and an answer may call the callbacks the plugin gave the session
 * (`bundler.resolve`, `bundler.load`, `onWarning`) the way the engine does.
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

export type FakeSession = {
  calls: FakeCall[];
  closed: boolean;
  input: HostSessionInput<any>;
};

export type FakeCall = {
  context: any;
  file: HostFile;
  input: HostSessionInput<any>;
  session: FakeSession;
};

/** What a call returns; the rest of the output is the input, unchanged. */
export type Answer = (call: FakeCall) => Promise<Partial<HostOutput>>;

export type FakeHostSessions = {
  /** Answers the calls that `answerOnce` did not take. */
  answer: Answer;
  /** Every session the plugin opened, in order. */
  sessions: FakeSession[];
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
      const session: FakeSession = { calls: [], closed: false, input };
      fake.sessions.push(session);

      return {
        async close() {
          session.closed = true;
        },
        invalidate: () => [],
        async transform(file, context) {
          if (session.closed) {
            throw new Error('[wyw-in-js] The host session is closed');
          }

          const call: FakeCall = { context, file, input, session };
          session.calls.push(call);
          const answer = queued.shift() ?? fake.answer;
          return toOutput(file, await answer(call));
        },
      };
    },
    reset() {
      queued.length = 0;
      fake.answer = unchanged;
      fake.sessions.length = 0;
    },
    sessions: [],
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
