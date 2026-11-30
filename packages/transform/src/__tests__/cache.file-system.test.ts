import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isFileStatUnchanged, toFileStat } from '../cache/fileStat';
import { nodeFileSystem, type CacheFileStats } from '../cache/fileSystem';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

type Disk = {
  cleanup(): void;
  // The contract is checked on raw paths, a query included.
  fileSystem: {
    readFile(filename: string): string;
    stat(filename: string): CacheFileStats;
  };
  root: string;
  write(filename: string, content: string): void;
};

const disks: Record<'memory' | 'node', () => Disk> = {
  memory: () => {
    const fileSystem = new MemoryFileSystem();
    return {
      cleanup: () => {},
      fileSystem,
      root: '/project',
      write: (filename, content) => fileSystem.write(filename, content),
    };
  },
  node: () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wyw-cache-fs-'));
    return {
      cleanup: () => fs.rmSync(root, { force: true, recursive: true }),
      fileSystem: nodeFileSystem,
      root,
      write: (filename, content) => fs.writeFileSync(filename, content),
    };
  },
};

const errorCode = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return (error as { code?: unknown }).code;
  }

  return 'no error';
};

describe.each(['memory', 'node'] as const)(
  'the %s file system of the transform cache',
  (kind) => {
    let disk: Disk;

    beforeEach(() => {
      disk = disks[kind]();
    });

    afterEach(() => {
      disk.cleanup();
    });

    it('reads the text that was written, decoded as UTF-8', () => {
      const filename = path.join(disk.root, 'token.ts');
      disk.write(filename, 'export const token = "λ";');

      expect(disk.fileSystem.readFile(filename)).toBe(
        'export const token = "λ";'
      );
    });

    it('reports a missing file as ENOENT', () => {
      const filename = path.join(disk.root, 'missing.ts');

      expect(errorCode(() => disk.fileSystem.readFile(filename))).toBe(
        'ENOENT'
      );
      expect(errorCode(() => disk.fileSystem.stat(filename))).toBe('ENOENT');
    });

    it('reports a path through a file as ENOTDIR', () => {
      const filename = path.join(disk.root, 'token.ts');
      disk.write(filename, 'export const token = 1;');

      expect(
        errorCode(() => disk.fileSystem.readFile(`${filename}/nested.ts`))
      ).toBe('ENOTDIR');
      expect(
        errorCode(() => disk.fileSystem.stat(`${filename}/nested.ts`))
      ).toBe('ENOTDIR');
    });

    it('reads exactly the given path, without removing a query', () => {
      const filename = path.join(disk.root, 'token.ts');
      disk.write(filename, 'export const token = 1;');

      expect(errorCode(() => disk.fileSystem.readFile(`${filename}?raw`))).toBe(
        'ENOENT'
      );
    });

    it('gives a stat whose fingerprint changes when the file is rewritten', () => {
      const filename = path.join(disk.root, 'token.ts');
      disk.write(filename, 'export const token = 1;');
      const before = toFileStat(disk.fileSystem.stat(filename));

      disk.write(filename, 'export const token = 1000;');
      const after = toFileStat(disk.fileSystem.stat(filename));

      expect(before.fingerprint).not.toBeNull();
      expect(after.fingerprint).not.toBeNull();
      expect(after.fingerprint).not.toBe(before.fingerprint);
      expect(isFileStatUnchanged(after, before)).toBe(false);
    });
  }
);

describe('toFileStat', () => {
  it('fingerprints a stat by its nanosecond times, size and inode', () => {
    const fileSystem = new MemoryFileSystem();
    fileSystem.write('/project/token.ts', 'abc', {
      ctimeNs: 2_000_000_005n,
      mtimeNs: 1_500_000_007n,
    });

    expect(toFileStat(fileSystem.stat('/project/token.ts'))).toEqual({
      fingerprint: '1500000007\u00002000000005\u00003\u00001',
      mtimeMs: 1500,
    });
  });

  it('reads no field of a node stat that the memory adapter does not give', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wyw-cache-fs-'));
    try {
      const filename = path.join(root, 'token.ts');
      fs.writeFileSync(filename, 'export const token = 1;');
      const stats = fs.statSync(filename, { bigint: true });

      expect(toFileStat(stats)).toEqual(
        toFileStat({
          ctimeNs: stats.ctimeNs,
          ino: stats.ino,
          mtimeMs: stats.mtimeMs,
          mtimeNs: stats.mtimeNs,
          size: stats.size,
        })
      );
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it('fingerprints a millisecond stat when it has a change time, size and inode', () => {
    expect(
      toFileStat({ ctimeMs: 500, ino: 7, mtimeMs: 123, size: 27 })
    ).toEqual({ fingerprint: '123\u0000500\u000027\u00007', mtimeMs: 123 });
  });

  it('compares a stat without a fingerprint by its modification time only', () => {
    const cached = toFileStat({ mtimeMs: 123 });

    expect(cached).toEqual({ fingerprint: null, mtimeMs: 123 });
    expect(
      isFileStatUnchanged(
        toFileStat({ ctimeMs: 501, ino: 7, mtimeMs: 123, size: 28 }),
        cached
      )
    ).toBe(true);
    expect(isFileStatUnchanged(toFileStat({ mtimeMs: 124 }), cached)).toBe(
      false
    );
  });
});
