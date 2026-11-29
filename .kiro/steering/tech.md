---
inclusion: always
---

# GhostPager Tech Rules

## Stack

- TypeScript (strict), Vite for the frontend, Vitest for tests, fast-check for property tests.
- Node HTTP server on `node:http`. No web framework.
- Single-page frontend, no UI framework required.
- File store behind a `Store` interface. No database.

## Free public demo only

- Everything must run free of charge. No paid services, no paid tiers, no trials.
- No API keys, tokens, or secrets anywhere in the repo, config, logs, or docs. Config uses non-secret env vars only.
- Hosting target: Render free web service via `render.yaml`. The app must stay up until 29 Jan 2027.
- The README states plainly that the free-tier store resets on a host restart.

## Determinism rules

- Core logic in `src/core` is pure. It receives time as an argument and never calls `Date.now()` or `Math.random()` directly.
- The server injects a `Clock`; tests inject a fake clock. IDs come from an injected generator in tests.
- Time zone math goes through `Intl.DateTimeFormat`, never manual offset arithmetic.
- Message order is decided by a monotonic `seq`, never by timestamps alone.
- Tests must not depend on real time, network, or the machine timezone.

## Quality rules

- Run related tests after saving batching sources (hook) and the full suite, typecheck, and `npm run rules:check` after each task (hook).
- Everything in English. No em dashes or en dashes in any file or commit message; use hyphens or commas.
- `.kiro` stays tracked and is never added to `.gitignore`.
- Use the custom agent `.kiro/agents/digest-triage.json` for the digest feature.
- Use the `fetch` MCP server (`.kiro/settings/mcp.json`) to read URL contents instead of guessing.
