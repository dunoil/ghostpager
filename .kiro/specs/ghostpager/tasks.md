# GhostPager Implementation Plan

These tasks are a plan for later implementation sessions. A box is ticked only when the task is genuinely implemented and its tests pass. Implementation sessions must follow this order, use `.kiro/agents/digest-triage.json` for the digest feature, and rely on the hooks in `.kiro/hooks/test-on-save.json`.

Each task lists the requirement IDs it satisfies.

Verification note for tasks 1 to 4: the Kiro Web sandbox has no npm registry access, so `npm install` could not run, no `package-lock.json` exists yet, and real Vitest, Vite and `@types/node` were not available. The tests were run with a small `node:test` stand-in for the Vitest API (kept outside the repo), and typechecked with the sandbox TypeScript against a local copy of `@types/node`. Before relying on these ticks, run `npm install` (which creates the lockfile that `npm ci` needs on the host) and then `npm test` and `npm run typecheck` somewhere with registry access.

Verification note for tasks 5 to 10 (session 3): the sandbox still had no registry access (npm install returned 403), so real Vitest, Vite and fast-check did NOT run. Tests ran on a node:test stand-in for the Vitest API plus a small seeded fast-check substitute without shrinking, and the code was typechecked with the sandbox TypeScript. `vite build` was not run. The web app was only exercised in a jsdom smoke script outside the repo. Before relying on these ticks, run `npm install`, `npm test`, `npm run typecheck` and `npm run build` where the registry is reachable; the property tests are written against the real fast-check v4 API.

- [x] 1. Scaffold and types: `package.json`, `tsconfig.json`, Vite and Vitest config, folder layout from `steering/structure.md`, shared types (`Pager`, `Message`, `Batch`, `Digest`, `Store`, `Clock`). Requirements: R9
- [x] 2. Config: env parsing with safe defaults (`PORT`, `DATA_FILE`, `TICK_MS`, rate limit values), no secrets. Requirements: R8, R9, R10
- [x] 3. HTTP helper: router, JSON body reader with size cap, error boundary, error shape, security headers, static file serving for the built SPA. Requirements: R2, R9
- [x] 4. Store: `Store` interface, `FileStore` with atomic write and per-pager mutex, in-memory store for tests. Requirements: R5, R8
- [x] 5. Batching and urgent logic: timezone helpers (DST safe), `nextBatch`, `runDueBatches`, urgent decision, validation. Requirements: R1, R2, R3, R4, R5
- [x] 6. Digest builder using the `digest-triage` agent: deterministic digest from delivered messages, headline, counts. Requirements: R6
- [x] 7. API and scheduler: endpoints from `design.md`, rate limiting on sends and creation, tick loop calling `runDueBatches`. Requirements: R1, R2, R3, R4, R5, R6
- [x] 8. Web app: create view, pager view with LCD, wordmark, chunky controls, queue counter, countdown, beep at batch time, digest view, light and dark themes, accessibility. Requirements: R1, R2, R3, R6, R7
- [x] 9. Property-based tests (fast-check) for batching invariants: no delivery before batch time unless urgent; order preserved; no duplicates under repeated or late runs; urgent at most once per pager-local day. Requirements: R3, R4, R5
- [x] 10. Unit and API tests for validation, 404 on unknown pager, empty message rejection, rate limiting, digest content. Requirements: R1, R2, R6
- [x] 11. Rules check script: fails on key-like secrets, on `.kiro` listed in `.gitignore`, on `.kiro` untracked, and on em or en dash characters in tracked text files; exposed as `npm run rules:check`. Requirements: R9, R10
- [x] 12. `render.yaml`: free web service, build and start commands, health check `/api/health`, no secrets. Requirements: R10
- [x] 13. Documentation: `README.md` (what it is, live link, how to run, plain statement that the free-tier store resets on a host restart), `docs/KIRO_USAGE.md` (how specs, steering, hooks, MCP and the custom agent were used), `docs/DEMO_NOTES.md` (60-second demo script, with batch times set near the current time). Requirements: R6, R8, R10
- [x] 14. Deploy and verify: deploy on the free host, check the live URL, check availability plan through 29 Jan 2027, add the live link to the README. Live at https://ghostpager.onrender.com, verified 29 Nov 2026 (homepage, health, pager flow, scheduler delivery on its own tick); availability plan in README.md. Requirements: R10

Custom agent for the digest feature: `.kiro/agents/digest-triage.json`.
