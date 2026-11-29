import { createServer } from "node:http";
import { loadConfig } from "./config.ts";
import { createApi } from "./api.ts";
import { createRequestHandler } from "./http.ts";
import { cryptoIds } from "./ids.ts";
import { createScheduler } from "./scheduler.ts";
import { FileStore } from "../store/file-store.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const store = await FileStore.open(config.dataFile);
  const clock = { now: () => new Date() };

  const router = createApi({ store, clock, ids: cryptoIds, config });
  const server = createServer(
    createRequestHandler({
      router,
      staticDir: config.staticDir,
      maxBodyBytes: config.maxBodyBytes,
      trustProxyHops: config.trustProxyHops,
    }),
  );

  const scheduler = createScheduler({ store, clock, tickMs: config.tickMs });
  scheduler.start();

  const shutdown = (): void => {
    scheduler.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  server.listen(config.port, () => {
    console.log(`GhostPager listening on port ${config.port}`);
  });
}

main().catch((err: unknown) => {
  console.error("GhostPager failed to start:", err instanceof Error ? err.message : err);
  process.exit(1);
});
