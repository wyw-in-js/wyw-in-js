import { toDiskPath, type DiskPath, type RequestId } from './cacheKey';

/** Invalidations of files, and which of them consumers have already seen. */
export class FileInvalidations {
  private readonly consumedVersions = new Map<RequestId, number>();

  /**
   * Files invalidated through `invalidateForFile`, e.g. by a dev server. Kept
   * until the freshness state is reset, like the change versions: no later
   * read proves that every earlier consumer saw the recorded disk bytes. Not
   * even a read of the bytes the file had when it was invalidated does: an
   * edit read by a new importer in between may have been reverted.
   */
  private readonly explicitFiles = new Set<DiskPath>();

  private readonly versions = new Map<DiskPath, number>();

  public clear(): void {
    this.consumedVersions.clear();
    this.explicitFiles.clear();
    this.versions.clear();
  }

  public consume(id: RequestId): boolean {
    const version = this.versions.get(toDiskPath(id));
    if (version === undefined) return false;

    const consumedVersion = this.consumedVersions.get(id) ?? 0;
    if (consumedVersion >= version) return false;

    this.consumedVersions.set(id, version);
    return true;
  }

  public isExplicit(id: RequestId): boolean {
    return this.explicitFiles.has(toDiskPath(id));
  }

  /** A new version for `consume`: every eviction, and lifecycle recovery. */
  public mark(id: RequestId): void {
    const key = toDiskPath(id);
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }

  /** Records an `invalidateForFile` call; see `explicitFiles`. */
  public markExplicit(id: RequestId): void {
    this.explicitFiles.add(toDiskPath(id));
  }
}
