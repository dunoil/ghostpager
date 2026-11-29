import { runDueBatches } from "../core/batching.ts";
import type { Clock } from "../core/types.ts";
import type { Logger } from "./http.ts";
import { consoleLogger } from "./http.ts";
import type { Store } from "../store/store.ts";

export interface SchedulerOptions {
  store: Store;
  clock: Clock;
  tickMs: number;
  logger?: Logger;
}

export interface Scheduler {
  /** Run one pass over all pagers. Resolves with the number of batches fired. */
  tick(): Promise<number>;
  start(): void;
  stop(): void;
}

/**
 * The tick loop (design section 5). It only calls runDueBatches, the same
 * function the trigger endpoint calls. A late or missed tick is harmless,
 * because delivery depends on the batch time and not on when the tick runs.
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const logger = options.logger ?? consoleLogger;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<number> | null = null;

  const pass = async (): Promise<number> => {
    let fired = 0;
    let ids: string[];
    try {
      ids = await options.store.listPagerIds();
    } catch (err) {
      logger.error("Scheduler could not list pagers", err);
      return 0;
    }
    const now = options.clock.now();
    for (const id of ids) {
      try {
        fired += (await runDueBatches(options.store, id, now)).length;
      } catch (err) {
        // One failing pager must not stop the others.
        logger.error(`Scheduler failed for pager ${id}`, err);
      }
    }
    return fired;
  };

  const tick = (): Promise<number> => {
    // Never run two passes at once. A slow pass makes the next tick join it.
    if (running) return running;
    running = pass().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void tick();
      }, options.tickMs);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
