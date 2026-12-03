import * as actualTransform from '@wyw-in-js/transform';
import type { HostSessionInput, HostWarning } from '@wyw-in-js/transform';

import {
  createFakeHostSessions,
  mockTransformModule,
} from './__utils__/host-session-mock';

const fake = createFakeHostSessions();
const realTransform = { ...actualTransform };

jest.mock('@wyw-in-js/transform', () =>
  mockTransformModule(realTransform, fake)
);

// A query gives this file its own copy of the plugin, bound to the mocks above.
// eslint-disable-next-line import/no-unresolved
const loadWywInJS = () => import('../index?processor-diagnostics');

const diagnostics: HostWarning[] = [
  {
    category: 'test-warning',
    className: 'test',
    displayName: 'test',
    end: { line: 2, column: 12 },
    filename: '/abs/src/entry.ts',
    message: 'A processor warning',
    severity: 'warning',
    source: 'processor',
    start: { line: 2, column: 4 },
  },
  {
    category: 'test-error',
    className: 'dependency',
    displayName: 'dependency',
    end: null,
    filename: '/abs/src/dependency.ts',
    message: 'A processor error',
    severity: 'error',
    source: 'processor',
    start: null,
  },
];

const pipelineWarning = (message: string): HostWarning => ({
  filename: '/abs/src/entry.ts',
  message,
  severity: 'warning',
  source: 'pipeline',
});

const createContext = () => ({
  error: jest.fn(),
  meta: { rollupVersion: '4.0.0' },
  resolve: jest.fn(async () => null),
  warn: jest.fn(),
});

const messagesOf = (warn: jest.Mock) =>
  warn.mock.calls.map(([warning]) =>
    typeof warning === 'string' ? warning : warning.message
  );

describe('@wyw-in-js/rollup processor diagnostics', () => {
  beforeEach(() => {
    fake.reset();
  });

  it('forwards processor diagnostics as warnings', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    fake.answer = async () => ({
      changed: true,
      code: 'export const a = "a";',
      warnings: [pipelineWarning('A runner line'), ...diagnostics],
    });
    const ctx = createContext();

    const result = await plugin.transform!.call(
      ctx as any,
      'code',
      '/abs/src/entry.ts'
    );

    // A diagnostic of any severity is a warning and does not fail the build.
    expect(result).toMatchObject({ code: 'export const a = "a";' });
    expect(ctx.error).not.toHaveBeenCalled();
    expect(messagesOf(ctx.warn)).toEqual([
      'A runner line',
      expect.stringContaining(
        '[wyw-in-js] warning [test-warning] A processor warning\n' +
          '  at /abs/src/entry.ts:2:5 (test)'
      ),
      expect.stringContaining(
        '[wyw-in-js] error [test-error] A processor error\n' +
          '  at /abs/src/dependency.ts (dependency)'
      ),
    ]);
  });

  it('prints the warnings outside an output through the context they belong to', async () => {
    const { default: wywInJS } = await loadWywInJS();
    const plugin = wywInJS({ serializeTransform: false });
    const failure = new Error('evaluation failed');
    let onWarning: HostSessionInput<unknown>['onWarning'];
    fake.answer = async ({ context, input }) => {
      ({ onWarning } = input);
      input.onWarning?.(pipelineWarning('A line of the failed call'), context);
      throw failure;
    };
    const ctx = createContext();
    const consoleWarn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {});

    try {
      await expect(
        plugin.transform!.call(ctx as any, 'code', '/abs/src/entry.ts')
      ).rejects.toBe(failure);
      onWarning?.(pipelineWarning('A line before any call'), undefined);

      expect(messagesOf(ctx.warn)).toEqual(['A line of the failed call']);
      expect(consoleWarn.mock.calls).toEqual([['A line before any call']]);
    } finally {
      consoleWarn.mockRestore();
    }
  });
});
