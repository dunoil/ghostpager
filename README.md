# GhostPager

The pager, reborn. Messages arrive in batches, not in a stream.

Kiroween 2026, Resurrection category. Built with Kiro, spec first.

Live URL: https://ghostpager.onrender.com. Repo: https://github.com/dunoil/ghostpager. Demo video: https://www.youtube.com/watch?v=yk59JCitjpg

## What it is

GhostPager is a retro LCD pager on the web. You create a pager, share its link, and anyone with the link can send it short messages (up to 500 characters). Nothing shows up when a message is sent. The pager holds messages and delivers them together at the batch times you chose (default 08:00, 13:00 and 18:00 in the pager's time zone). At batch time the pager beeps, the messages appear on the LCD, and a digest of the batch is saved.

## The batching mechanic

- A pager has 1 to 6 batch times per day and an IANA time zone.
- A sent message is queued for the next batch time. The sender is told which batch it is queued for. The text of queued messages is never returned by the API.
- A scheduler ticks every 15 seconds by default and delivers any batch whose time has passed. The batch endpoint is idempotent and only delivers batches that are due, so it is safe for the web app to call it.
- Each pager gets one urgent message per day. An urgent message skips the queue and is delivered immediately. Further urgent messages that day are queued like normal ones.
- Each delivered batch produces a digest. An empty batch writes nothing: no batch record, no digest. Daily totals are available per pager.

## Run it locally

Requires Node 22.18 or newer.

```
npm install
npm run dev          # Vite dev server for the web app
npm run build        # builds the web app and the server
npm start            # runs the server, default http://localhost:3000
npm test             # Vitest
npm run typecheck
npm run rules:check  # dashes, secrets, .kiro, spec files, task ticks
```

`npm start` serves the built app from `dist/web` and the API under `/api`.

### Environment variables

All are optional and none is secret. An invalid value stops the server at start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | TCP port |
| `DATA_FILE` | `data/ghostpager.json` | JSON store file |
| `TICK_MS` | `15000` | Scheduler tick in milliseconds (100 to 3600000) |
| `STATIC_DIR` | `dist/web` | Folder with the built web app |
| `SEND_LIMIT_PER_MINUTE_IP` | `10` | Sends per client IP per minute |
| `SEND_LIMIT_PER_HOUR_PAGER` | `60` | Sends per pager per hour |
| `BATCH_LIMIT_PER_MINUTE_IP` | `30` | Batch trigger calls per client IP per minute |
| `CREATE_LIMIT_PER_HOUR_IP` | `10` | Pager creations per client IP per hour |
| `TRUST_PROXY_HOPS` | `0` | Trusted reverse proxies in front of the server (0 to 5) |

### Storage warning

The store is a JSON file on the host disk. On the Render free tier the disk is not persistent, so **the store resets whenever the host restarts or redeploys, and all pagers and messages are lost.** The free tier also sleeps idle services. Delivered messages can be exported per pager at any time with `GET /api/pagers/:id/digests`, so download your digests before a restart if you want to keep them. The batch trigger endpoint is rate limited (30 per minute per client IP); a `429` there only delays the on-screen refresh, the server-side scheduler still delivers the batch.

### Availability

The app stays deployed on Render (free tier) until at least 29 Jan 2027, the end of Kiroween judging. The free tier sleeps after about 15 minutes idle, so the first request after idle can take up to a minute; the service itself stays up and restarts automatically. A host restart or redeploy resets the file store and all pagers and messages are lost, so export anything you want to keep with `GET /api/pagers/:id/digests` first. No paid plan is needed for the app to stay available.

## API

JSON over HTTP. Rate limits return `429` with a `Retry-After` header. Validation failures return `400` with a code, a message and the offending field.

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Returns `{ "ok": true }` |
| `POST /api/pagers` | Create a pager. Body: `name` (at most 40 characters), `timezone`, `batchTimes`. Returns `201` with `id`, `link` (`/p/<id>`) and `pager` |
| `POST /api/pagers/:id/messages` | Send a message. Body: `body` (1 to 500 characters), optional `urgent` (boolean). Returns `202` with `messageId`, `queuedFor`, `queuedForAt`, `deliveredNow`, `urgentAccepted`, `urgentAvailable` |
| `GET /api/pagers/:id` | Pager state: `pager`, `now`, `queuedCount`, `nextBatchAt`, `nextBatchKey`, `urgentAvailable`, and up to the last 100 `delivered` messages. Queued text is never included |
| `POST /api/pagers/:id/batch` | Deliver batches that are due. Safe to call repeatedly. Returns `{ "fired": ... }` |
| `GET /api/pagers/:id/digests` | All digests plus `dailyTotals` |
| `GET /api/pagers/:id/digests/:batchKey` | One digest, or `404` |

## Built with Kiro

The project was written spec first: requirements, design and tasks in `.kiro/specs/ghostpager/`, steering in `.kiro/steering/`, plus a hook, an MCP settings file and a custom agent definition under `.kiro/`. Work was done across a spec session and several implementation sessions. See [docs/KIRO_USAGE.md](docs/KIRO_USAGE.md) for what each session built, the credits used, and an honest list of what did not run (the hook, the MCP server and the custom agent). See [docs/DEMO_NOTES.md](docs/DEMO_NOTES.md) for the demo story.

## License

MIT
