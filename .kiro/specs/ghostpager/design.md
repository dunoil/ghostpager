# GhostPager Design

Implements `requirements.md` (R1 to R10). Plan in `tasks.md`.

## 1. Architecture

```
Browser SPA (Vite, TypeScript)  <--HTTP JSON-->  Node HTTP server (node:http)
                                                   |-- router + http helpers
                                                   |-- api handlers
                                                   |-- scheduler (tick loop)
                                                   |-- core: batching, urgent, digest (pure)
                                                   '-- Store interface -> FileStore (JSON file)
```

Principles:

- Core logic in `src/core` is pure and takes the current time as an argument. It never calls `Date.now()` itself. This keeps tests deterministic.
- The server injects a `Clock` (`now(): Date`). Tests inject a fake clock.
- The scheduler only calls the same `runDueBatches(pager, now)` function that the trigger endpoint calls.
- No external services, no API keys, no database.

## 2. Data model

```ts
Pager {
  id: string              // base32, >= 80 bits random (crypto.randomBytes)
  name: string            // 0 to 40 chars, display only
  timezone: string        // IANA, e.g. "Europe/Berlin"
  batchTimes: string[]    // "HH:MM", sorted, unique, 1 to 6; default 08:00,13:00,18:00
  createdAt: string       // ISO UTC
  urgentUsedDay: string | null   // "YYYY-MM-DD" in pager timezone
  nextSeq: number         // monotonic counter for send order
}

Message {
  id: string
  pagerId: string
  seq: number             // send order within the pager
  body: string            // 1 to 500 chars, plain text
  sentAt: string          // ISO UTC
  urgent: boolean         // true only if it was actually delivered as urgent
  targetBatch: string     // batch key, "YYYY-MM-DDTHH:MM" local, or "urgent"
  deliveredAt: string | null
}

Batch {
  key: string             // "YYYY-MM-DDTHH:MM" in pager local time, or "urgent:<messageId>"
  pagerId: string
  scheduledFor: string    // ISO UTC instant of the batch time
  firedAt: string | null
  messageIds: string[]    // in seq order
}

Digest {
  batchKey: string
  pagerId: string
  generatedAt: string
  count: number
  urgentCount: number
  items: { messageId, sentAt, deliveredAt, body, urgent }[]
  headline: string        // short factual line, e.g. "3 messages, 1 urgent"
}
```

## 3. Store interface

```ts
interface Store {
  getPager(id): Promise<Pager | null>
  putPager(p): Promise<void>
  listMessages(pagerId): Promise<Message[]>
  putMessage(m): Promise<void>
  getBatch(pagerId, key): Promise<Batch | null>
  putBatch(b): Promise<void>
  getDigest(pagerId, key): Promise<Digest | null>
  putDigest(d): Promise<void>
  listDigests(pagerId): Promise<Digest[]>
  listPagerIds(): Promise<string[]>                       // for the scheduler
  withPagerLock<T>(pagerId, fn: () => Promise<T>): Promise<T>   // per-pager mutex
}
```

Implementation notes (task 4): reads return copies; a put that rejects leaves the state unchanged (the in-memory change is rolled back); `listMessages` sorts by `seq`. `MemoryStore` is the in-memory implementation for tests and the base class of `FileStore`. `FileStore.open(path)` refuses to start on a corrupt file instead of discarding data. The lock is not re-entrant.

`FileStore` keeps a single JSON document, loads on start, and saves with write-temp-then-rename. A per-pager async mutex serializes mutations (send, urgent decision, batch run). On Render free tier the disk is ephemeral, so the file resets on restart (R8.4, stated in README).

## 4. API

All JSON. Base path `/api`.

| Endpoint | Purpose | Success | Errors |
|---|---|---|---|
| `POST /api/pagers` body `{name?, timezone?, batchTimes?}` | create pager (R1) | 201 `{id, link, pager}` | 400 validation |
| `POST /api/pagers/:id/messages` body `{body, urgent?}` | send (R2, R4) | 202 `{messageId, queuedFor, deliveredNow, urgentAccepted}` | 400, 404, 429 |
| `GET /api/pagers/:id` | pager state | 200 `{pager, queuedCount, nextBatchAt, urgentAvailable, delivered[]}` | 404 |
| `POST /api/pagers/:id/batch` | trigger due batches (idempotent, never early) | 200 `{fired: batchKey[]}` | 404 |
| `GET /api/pagers/:id/digests` and `GET /api/pagers/:id/digests/:batchKey` | digest view (R6) | 200 | 404 |
| `GET /api/health` | liveness for host | 200 | none |

`GET /api/pagers/:id` never returns the text of queued messages (R3.5).

The trigger endpoint only delivers batches whose time has passed according to the server clock. It cannot force an early delivery, so it is safe to leave public.

## 5. Batching algorithm

Definitions: `localDay(t, tz)` is the `YYYY-MM-DD` of instant `t` in timezone `tz`. `batchInstant(day, "HH:MM", tz)` is the UTC instant of that wall time (use `Intl.DateTimeFormat` with the zone; for a time that does not exist on a DST gap, use the first valid instant after the gap; for a repeated time, use the first occurrence).

`nextBatch(sentAt, pager)`:

1. Walk the pager's local days starting at `localDay(sentAt)`.
2. For each day, for each batch time ascending, compute `batchInstant`.
3. Return the first instant strictly greater than `sentAt`. Key it as `YYYY-MM-DDTHH:MM`.

`runDueBatches(pager, now)`:

1. Collect undelivered, non-queued-as-urgent-delivered messages whose `targetBatch` instant is `<= now`.
2. Group by `targetBatch`, order groups by instant, order messages by `seq`.
3. For each group, in one store transaction under the pager mutex: set `deliveredAt = now`, write the `Batch` with `firedAt`, build the `Digest`.
4. A message with `deliveredAt != null` is never selected again, so repeated runs and catch-up after downtime cannot duplicate (R5.4).

The scheduler ticks every 15 seconds and calls `runDueBatches` for pagers with queued messages. Late ticks are fine because delivery is decided by `targetBatch <= now`.

## 6. Urgent rule

On `send(body, urgent=true, now)`, under the pager mutex:

1. `day = localDay(now, pager.timezone)`.
2. If `pager.urgentUsedDay !== day`: set `urgentUsedDay = day`, mark the message `urgent = true`, `targetBatch = "urgent:<id>"`, `deliveredAt = now`, write an immediate one-message batch and digest, respond `deliveredNow: true`.
3. Otherwise treat it exactly like a normal message (`urgent = false`, `queuedFor = nextBatch(now)`), respond `urgentAccepted: false`.

The mutex makes two simultaneous urgent sends resolve to exactly one immediate delivery (R4.4). The flag resets implicitly because it is compared to the current local day.

## 7. Digest and custom agent

The digest feature is built with the custom agent at:

`.kiro/agents/digest-triage.json`

Role: compose each batch's digest from the delivered messages, short and factual, never invent messages. Implementation sessions MUST use this agent for the digest feature (the digest builder, its prompt-free deterministic headline logic, and its tests). The runtime app does not call any AI service. The digest in the running app is produced by deterministic code in `src/core/digest.ts`, written with the agent's rules: only delivered messages, original order, counts that match, no added text.

## 8. Error handling

- All errors return JSON `{error: {code, message, field?}}` with the proper status: 400 validation, 404 unknown pager or route, 405 wrong method, 413 body over 4 KB, 429 rate limited, 500 unexpected (generic message, details only in server logs).
- The server never crashes on a bad request. Handlers are wrapped in one error boundary.
- Store write failures return 500 and leave the in-memory state unchanged.

## 9. Security

- No secrets or API keys in the repo, config, or logs. Config comes from non-secret env vars (`PORT`, `DATA_FILE`, `TICK_MS`). A rules check script fails the build if it finds key-like strings.
- Input validation at the HTTP boundary: JSON only, body size cap, message length 1 to 500, timezone checked against `Intl`, batch times checked by regex.
- Rate limiting on sends: per pager and per client IP, in-memory token bucket (for example 10 sends per minute per IP and 60 per hour per pager). Excess returns 429 with `Retry-After`.
- Pager creation is rate limited per IP as well.
- Pager IDs are random with at least 80 bits; 404 for unknown IDs gives no hint about valid IDs.
- Message text is stored as plain text and rendered with `textContent`, never `innerHTML`.
- Security headers: `Content-Security-Policy` (self only), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.
- `.kiro` stays tracked in git and is never added to `.gitignore`.

## 10. Frontend

Single page, hash or path routes: `/` (create), `/p/:id` (pager). LCD component (monospace pixel font, green or amber on dark, dark on grey in light theme), chunky buttons (send, urgent, mute, theme), wordmark, queue counter, countdown to next batch in pager time, Web Audio beep at batch time after a first user gesture. Polling `GET /api/pagers/:id` every 10 seconds.

## 11. Testing strategy

- Unit tests for each core module.
- Property-based tests (fast-check) for: no delivery before batch time unless urgent; order preserved; no duplicates under repeated runs; urgent at most once per pager-local day.
- API tests against an in-process server with a fake clock.
- A rules check script (secrets, `.kiro` tracked, no dash characters in docs) run by the PostTaskExec hook.

## 12. Hosting

`render.yaml` for a free Render web service: build `npm ci && npm run build`, start `npm start`, health check `/api/health`, no secrets, free plan. Must remain up through 29 Jan 2027.
