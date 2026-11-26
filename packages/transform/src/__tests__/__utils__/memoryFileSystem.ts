import type { CacheFileStats, CacheFileSystem } from '../../cache/fileSystem';

type MemoryFile = {
  content: string;
  ctimeNs: bigint;
  ino: bigint;
  mtimeNs: bigint;
};

type Operation = 'readFile' | 'stat';

export type MemoryFileSystemOptions = {
  /**
   * Report only the modification time in milliseconds, as an exotic disk may:
   * the cache then has no stat fingerprint and proves files by their bytes.
   */
  mtimeOnlyStats?: boolean;
};

export type MemoryWriteOptions = {
  /** `preserve` keeps the change time of the current revision. */
  ctimeNs?: bigint | 'preserve';
  /** `preserve` keeps the modification time of the current revision. */
  mtimeNs?: bigint | 'preserve';
};

const NS_PER_MS = 1_000_000n;

const errnoError = (code: string, syscall: string, path: string): Error =>
  Object.assign(new Error(`${code}: ${syscall} '${path}'`), {
    code,
    path,
    syscall,
  });

/**
 * A disk for unit tests of the transform cache. Every write moves a clock by
 * one millisecond unless it gives its own times, so an edit is visible in the
 * stat the way it is on a real disk. A missing file is `ENOENT`, a path
 * through a file is `ENOTDIR`.
 */
export class MemoryFileSystem implements CacheFileSystem {
  /** The paths given to `readFile`, in order. */
  public readonly reads: string[] = [];

  /** The paths given to `stat`, in order. */
  public readonly stats: string[] = [];

  private clockNs = 1_000_000_000n;

  private readonly failures = new Map<
    string,
    { error: Error; operation?: Operation }
  >();

  private readonly files = new Map<string, MemoryFile>();

  private nextIno = 1n;

  private readonly statOverrides = new Map<string, CacheFileStats>();

  public constructor(
    files: Record<string, string> = {},
    private readonly options: MemoryFileSystemOptions = {}
  ) {
    Object.entries(files).forEach(([path, content]) => {
      this.write(path, content);
    });
  }

  /** Forgets the recorded `reads` and `stats`. */
  public clearLog(): void {
    this.reads.length = 0;
    this.stats.length = 0;
  }

  /** Undoes `fail` for `path`. */
  public clearFailure(path: string): void {
    this.failures.delete(path);
  }

  /** Makes `operation` (both when omitted) on `path` throw `error`. */
  public fail(path: string, error: Error, operation?: Operation): void {
    this.failures.set(path, { error, operation });
  }

  /** Answers `stat` of `path` with `stats` as given, e.g. a partial stat. */
  public overrideStat(path: string, stats: CacheFileStats): void {
    this.statOverrides.set(path, stats);
  }

  public readFile(path: string): string {
    this.reads.push(path);
    return this.lookup(path, 'readFile', 'open').content;
  }

  public remove(path: string): void {
    this.files.delete(path);
  }

  public stat(path: string): CacheFileStats {
    this.stats.push(path);
    const override = this.statOverrides.get(path);
    const file = this.lookup(path, 'stat', 'stat');
    if (override) return override;
    if (this.options.mtimeOnlyStats) {
      return { mtimeMs: Number(file.mtimeNs / NS_PER_MS) };
    }
    return {
      ctimeNs: file.ctimeNs,
      ino: file.ino,
      mtimeMs: file.mtimeNs / NS_PER_MS,
      mtimeNs: file.mtimeNs,
      size: BigInt(Buffer.byteLength(file.content)),
    };
  }

  public write(
    path: string,
    content: string,
    options: MemoryWriteOptions = {}
  ): void {
    const current = this.files.get(path);
    this.clockNs += NS_PER_MS;
    const time = (
      option: bigint | 'preserve' | undefined,
      previous: bigint | undefined
    ): bigint => {
      if (option === 'preserve') return previous ?? this.clockNs;
      return option ?? this.clockNs;
    };

    this.files.set(path, {
      content,
      ctimeNs: time(options.ctimeNs, current?.ctimeNs),
      ino: current?.ino ?? this.allocateIno(),
      mtimeNs: time(options.mtimeNs, current?.mtimeNs),
    });
  }

  private allocateIno(): bigint {
    const ino = this.nextIno;
    this.nextIno += 1n;
    return ino;
  }

  private lookup(
    path: string,
    operation: Operation,
    syscall: string
  ): MemoryFile {
    const failure = this.failures.get(path);
    if (failure && (failure.operation ?? operation) === operation) {
      throw failure.error;
    }

    const file = this.files.get(path);
    if (file) return file;

    const throughFile = [...path.matchAll(/\//g)].some(({ index }) =>
      this.files.has(path.slice(0, index))
    );
    throw errnoError(throughFile ? 'ENOTDIR' : 'ENOENT', syscall, path);
  }
}
