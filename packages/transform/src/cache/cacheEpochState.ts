import type { CacheEpochAbortedError } from '../transform/actions/CacheEpochAbortedError';

export interface CacheEpochState {
  abortController: AbortController;
  abortError: CacheEpochAbortedError | null;
  failure: Error | null;
  ready: Promise<void>;
  rejectReady: (error: Error) => void;
  resolveReady: () => void;
  status: 'failed' | 'pending' | 'ready';
}

export const createPendingEpochState = (): CacheEpochState => {
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => undefined);

  return {
    abortController: new AbortController(),
    abortError: null,
    failure: null,
    ready,
    rejectReady,
    resolveReady,
    status: 'pending',
  };
};

export const createReadyEpochState = (): CacheEpochState => ({
  abortController: new AbortController(),
  abortError: null,
  failure: null,
  ready: Promise.resolve(),
  rejectReady: () => {},
  resolveReady: () => {},
  status: 'ready',
});
