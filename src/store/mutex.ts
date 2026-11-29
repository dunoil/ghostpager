/**
 * A keyed async mutex. Calls with the same key run one at a time, in call
 * order. Calls with different keys run concurrently.
 *
 * Not re-entrant: calling run() with the same key from inside a running
 * callback waits for itself and never finishes. Do not nest.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.tails.set(key, tail);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      // Drop the entry once nothing newer is queued behind us.
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }
}
