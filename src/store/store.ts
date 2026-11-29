import type { Batch, Digest, Message, Pager } from "../core/types.ts";

/**
 * Storage contract for GhostPager (R8.3). The batching logic depends only on
 * this interface, so the file store can be swapped for another implementation.
 *
 * Rules every implementation follows:
 * - Reads return copies. Changing a returned object does not change the store;
 *   call a put method to save a change.
 * - A put that rejects leaves the stored state unchanged.
 * - listMessages returns messages sorted by seq ascending.
 * - listDigests returns digests sorted by generatedAt, then batchKey.
 */
export interface Store {
  getPager(id: string): Promise<Pager | null>;
  /** Insert or replace a pager by id. */
  putPager(pager: Pager): Promise<void>;
  /** Every pager id in the store, for the scheduler. */
  listPagerIds(): Promise<string[]>;

  listMessages(pagerId: string): Promise<Message[]>;
  /** Insert or replace a message by id. */
  putMessage(message: Message): Promise<void>;

  getBatch(pagerId: string, key: string): Promise<Batch | null>;
  putBatch(batch: Batch): Promise<void>;

  getDigest(pagerId: string, batchKey: string): Promise<Digest | null>;
  putDigest(digest: Digest): Promise<void>;
  listDigests(pagerId: string): Promise<Digest[]>;

  /**
   * Run fn while holding the lock for one pager. Sends, urgent decisions and
   * batch runs use this so they cannot interleave (R4.4, R5.4).
   * Not re-entrant: do not call withPagerLock inside fn for the same pager.
   */
  withPagerLock<T>(pagerId: string, fn: () => Promise<T>): Promise<T>;
}
