/**
 * A test double of the host session and the host engine of
 * `@wyw-in-js/transform`: the seam the plugin calls. It runs no pipeline: each
 * call gets the output its test answers, and an answer may call the callbacks
 * the plugin gave the session (`bundler.resolve`, `onWarning`) the way the
 * engine does. Like the real session, `invalidate` returns the roots whose
 * last output depended on a changed file, compared without `?query` and
 * `#hash`, and a closed session rejects every call. A test checks what the
 * plugin gives Vite, not what it gave the session.
 *
 * Every test file of this package runs in one `bun test` process, and the
 * first `jest.mock('@wyw-in-js/transform', ...)` factory of the process fixes
 * the set of export names the mocked module has; later factories only replace
 * the values of those names. Each file therefore builds its mock here, so that
 * every factory exports the same names and only the values differ. When the
 * plugin starts to use another export of `@wyw-in-js/transform`, add it here.
 */
import type {
  HostCss,
  HostEngine,
  HostFile,
  HostOutput,
  HostSession,
  HostSessionInput,
} from '@wyw-in-js/transform';

export type FakeCall = {
  context: unknown;
  file: HostFile;
  input: HostSessionInput<unknown>;
};

/** What a call returns; the rest of the output is the input, unchanged. */
export type Answer = (
  call: FakeCall
) => Partial<HostOutput> | Promise<Partial<HostOutput>>;

export type FakeHostSessions = {
  /** Answers the calls that `answerOnce` did not take. */
  answer: Answer;
  /** Answers the next call; queued answers go first, in order. */
  answerOnce(answer: Answer): void;
  createHostSession(input: HostSessionInput<unknown>): HostSession<unknown>;
  reset(): void;
};

const unchanged: Answer = () => ({});

const withoutQueryAndHash = (file: string): string => file.split(/[?#]/, 1)[0];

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
export const css = (text: string, map: string | null = null): HostCss => ({
  map,
  suggestedId: 'suggested.wyw-in-js.css',
  text,
});

/** The output of a transformed file with styles. */
export const withCss = (
  code: string,
  text: string,
  rest: Partial<HostOutput> = {}
): Partial<HostOutput> => ({ changed: true, code, css: css(text), ...rest });

export const createFakeHostSessions = (): FakeHostSessions => {
  const queued: Answer[] = [];

  const fake: FakeHostSessions = {
    answer: unchanged,
    answerOnce(answer) {
      queued.push(answer);
    },
    createHostSession(input) {
      let closed = false;
      // The files each root depended on in its last output.
      const roots = new Map<string, Set<string>>();

      return {
        async close() {
          closed = true;
          roots.clear();
        },
        invalidate(files) {
          if (closed) return [];
          const changed = new Set([...files].map(withoutQueryAndHash));
          return [...roots]
            .filter(([, dependsOn]) =>
              [...dependsOn].some((file) => changed.has(file))
            )
            .map(([root]) => root);
        },
        async transform(file, context) {
          if (closed) {
            throw new Error('[wyw-in-js] The host session is closed');
          }

          const answer = queued.shift() ?? fake.answer;
          const output = toOutput(file, await answer({ context, file, input }));
          roots.set(
            file.filename,
            new Set(
              [file.filename, ...output.dependencies].map(withoutQueryAndHash)
            )
          );
          return output;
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

// The fake session runs no engine: the engine only has to be released.
const createFakeEngine = (): HostEngine => ({
  open() {
    throw new Error('The fake host session opens no engine session');
  },
  release: async () => undefined,
});

/** The factory of a `jest.mock('@wyw-in-js/transform')` of this package. */
export const createTransformMock = (fake: FakeHostSessions) => ({
  __esModule: true,
  createFileReporter: () => ({
    emitter: { single: () => undefined },
    onDone: () => undefined,
  }),
  createHostEngine: createFakeEngine,
  createHostSession: (input: HostSessionInput<unknown>) =>
    fake.createHostSession(input),
  createTransformManifest: (metadata: object, context: object) => ({
    ...metadata,
    ...context,
    version: 1,
  }),
  getFileIdx: () => '1',
  stringifyTransformManifest: (manifest: unknown) =>
    `${JSON.stringify(manifest, null, 2)}\n`,
});
