import type { RequestId } from './cacheKey';

type Source = 'fs' | 'loaded';

/**
 * The content hashes of the revisions the cache accepted for each request, by
 * the channel that delivered them, and the hashes that one channel is expected
 * to deliver after the other one changed.
 */
export class ContentHashes {
  private readonly contentHashes = new Map<
    RequestId,
    { fs?: string; loaded?: string }
  >();

  private readonly pendingContentHashSynchronizations = new Map<
    RequestId,
    { hash: string; source: Source }
  >();

  public clear(): void {
    this.contentHashes.clear();
    this.pendingContentHashSynchronizations.clear();
  }

  public clearPendingSynchronizations(): void {
    this.pendingContentHashSynchronizations.clear();
  }

  public delete(id: RequestId): void {
    this.contentHashes.delete(id);
    this.pendingContentHashSynchronizations.delete(id);
  }

  public deletePendingSynchronization(id: RequestId): void {
    this.pendingContentHashSynchronizations.delete(id);
  }

  /** After a change of one channel, the other one may deliver `nextHash`. */
  public expectSynchronization(
    id: RequestId,
    source: Source,
    previousHash: string | undefined,
    nextHash: string
  ): void {
    if (previousHash === undefined || previousHash === nextHash) return;
    this.pendingContentHashSynchronizations.set(id, { hash: nextHash, source });
  }

  public get(id: RequestId): { fs?: string; loaded?: string } | undefined {
    return this.contentHashes.get(id);
  }

  public getPendingSynchronization(
    id: RequestId
  ): { hash: string; source: Source } | undefined {
    return this.pendingContentHashSynchronizations.get(id);
  }

  public has(id: RequestId): boolean {
    return this.contentHashes.has(id);
  }

  /**
   * Records `hash` for the channel `source`. Returns whether it is a new
   * loaded revision, whose raw disk baseline the caller has to capture: a
   * loader may change the representation of the source, so its bytes are
   * never compared with the bytes on disk, and an unchanged timestamp is not
   * trusted later. Republishing the same loaded revision must not hide an
   * intervening edit.
   */
  public set(
    id: RequestId,
    source: Source,
    hash: string,
    isPublication: boolean
  ): boolean {
    const pending = this.pendingContentHashSynchronizations.get(id);
    if (
      pending?.source === source &&
      (isPublication || pending.hash === hash)
    ) {
      this.pendingContentHashSynchronizations.delete(id);
    }

    const current = this.contentHashes.get(id);
    const isNewLoadedRevision = source === 'loaded' && current?.loaded !== hash;
    if (current) current[source] = hash;
    else this.contentHashes.set(id, { [source]: hash });
    return isNewLoadedRevision;
  }
}
