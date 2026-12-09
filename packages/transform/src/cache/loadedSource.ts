import { toRequestId, type RequestId } from './cacheKey';

type LoadedSource = { code: string; rawHash: string | undefined };

export class LoadedSources {
  private readonly sources = new Map<RequestId, LoadedSource>();

  private recoveryDepth = 0;

  public preserveDuringRecovery<T>(run: () => T): T {
    this.recoveryDepth += 1;
    try {
      return run();
    } finally {
      this.recoveryDepth -= 1;
    }
  }

  public clear(): void {
    if (this.recoveryDepth === 0) this.sources.clear();
  }

  public delete(filename: string): void {
    this.sources.delete(toRequestId(filename));
  }

  public record(
    filename: string,
    code: string,
    rawHash: string | undefined
  ): void {
    const id = toRequestId(filename);
    if (this.sources.get(id)?.code !== code) {
      this.sources.set(id, { code, rawHash });
    }
  }

  /** The hash of the disk bytes that the loaded code of `filename` came from. */
  public diskHashOf(filename: string): string | undefined {
    return this.sources.get(toRequestId(filename))?.rawHash;
  }

  public get(filename: string, rawHash: string): string | undefined {
    const source = this.sources.get(toRequestId(filename));
    return source?.rawHash === rawHash ? source.code : undefined;
  }
}
