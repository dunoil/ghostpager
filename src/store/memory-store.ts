import type { Batch, Digest, Message, Pager } from "../core/types.ts";
import { KeyedMutex } from "./mutex.ts";
import type { Store } from "./store.ts";

/** Plain-data snapshot of everything in a store. Also the file format. */
export interface StoreSnapshot {
  version: 1;
  pagers: Pager[];
  messages: Message[];
  batches: Batch[];
  digests: Digest[];
}

const SEP = "\u0000";
const keyOf = (pagerId: string, key: string): string => `${pagerId}${SEP}${key}`;

/**
 * In-memory store. Used directly in tests, and as the base of FileStore,
 * which overrides persist() to write to disk.
 *
 * Every write applies the change, calls persist(), and puts the old value
 * back if persist() rejects, so a failed write leaves the state unchanged.
 */
export class MemoryStore implements Store {
  private readonly pagers = new Map<string, Pager>();
  private readonly messages = new Map<string, Message>();
  private readonly batches = new Map<string, Batch>();
  private readonly digests = new Map<string, Digest>();
  private readonly mutex = new KeyedMutex();

  constructor(initial?: StoreSnapshot) {
    if (initial) {
      for (const p of initial.pagers) this.pagers.set(p.id, clone(p));
      for (const m of initial.messages) this.messages.set(m.id, clone(m));
      for (const b of initial.batches) this.batches.set(keyOf(b.pagerId, b.key), clone(b));
      for (const d of initial.digests) this.digests.set(keyOf(d.pagerId, d.batchKey), clone(d));
    }
  }

  /** Hook for subclasses. Called after every in-memory change. */
  protected async persist(): Promise<void> {}

  /** A deep copy of the full state, sorted so output is stable. */
  snapshot(): StoreSnapshot {
    return {
      version: 1,
      pagers: [...this.pagers.values()].sort(byString((p) => p.id)).map(clone),
      messages: [...this.messages.values()]
        .sort((a, b) => a.pagerId.localeCompare(b.pagerId) || a.seq - b.seq)
        .map(clone),
      batches: [...this.batches.values()]
        .sort(byString((b) => keyOf(b.pagerId, b.key)))
        .map(clone),
      digests: [...this.digests.values()]
        .sort(byString((d) => keyOf(d.pagerId, d.batchKey)))
        .map(clone),
    };
  }

  async getPager(id: string): Promise<Pager | null> {
    const p = this.pagers.get(id);
    return p ? clone(p) : null;
  }

  async putPager(pager: Pager): Promise<void> {
    await this.write(this.pagers, pager.id, clone(pager));
  }

  async listPagerIds(): Promise<string[]> {
    return [...this.pagers.keys()].sort();
  }

  async listMessages(pagerId: string): Promise<Message[]> {
    return [...this.messages.values()]
      .filter((m) => m.pagerId === pagerId)
      .sort((a, b) => a.seq - b.seq)
      .map(clone);
  }

  async putMessage(message: Message): Promise<void> {
    await this.write(this.messages, message.id, clone(message));
  }

  async getBatch(pagerId: string, key: string): Promise<Batch | null> {
    const b = this.batches.get(keyOf(pagerId, key));
    return b ? clone(b) : null;
  }

  async putBatch(batch: Batch): Promise<void> {
    await this.write(this.batches, keyOf(batch.pagerId, batch.key), clone(batch));
  }

  async getDigest(pagerId: string, batchKey: string): Promise<Digest | null> {
    const d = this.digests.get(keyOf(pagerId, batchKey));
    return d ? clone(d) : null;
  }

  async putDigest(digest: Digest): Promise<void> {
    await this.write(this.digests, keyOf(digest.pagerId, digest.batchKey), clone(digest));
  }

  async listDigests(pagerId: string): Promise<Digest[]> {
    return [...this.digests.values()]
      .filter((d) => d.pagerId === pagerId)
      .sort((a, b) => a.generatedAt.localeCompare(b.generatedAt) || a.batchKey.localeCompare(b.batchKey))
      .map(clone);
  }

  withPagerLock<T>(pagerId: string, fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(pagerId, fn);
  }

  private async write<V>(map: Map<string, V>, key: string, value: V): Promise<void> {
    const had = map.has(key);
    const previous = map.get(key);
    map.set(key, value);
    try {
      await this.persist();
    } catch (err) {
      if (had) map.set(key, previous as V);
      else map.delete(key);
      throw err;
    }
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function byString<T>(pick: (item: T) => string) {
  return (a: T, b: T): number => {
    const x = pick(a);
    const y = pick(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
}
