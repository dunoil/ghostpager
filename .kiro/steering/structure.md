---
inclusion: always
---

# GhostPager Structure

## Repo layout (target, built by implementation sessions)

```
.kiro/
  specs/ghostpager/    requirements.md, design.md, tasks.md
  steering/            product.md, tech.md, structure.md
  hooks/               test-on-save.json
  settings/            mcp.json
  agents/              digest-triage.json
docs/                  KIRO_USAGE.md, DEMO_NOTES.md
scripts/               rules-check.ts
src/
  core/                pure logic: time.ts, batching.ts, urgent.ts, digest.ts, validate.ts, types.ts
  server/              main.ts, config.ts, http.ts, router.ts, api.ts, scheduler.ts, ratelimit.ts
  store/               store.ts (interface), file-store.ts, memory-store.ts
  web/                 index.html, main.ts, lcd.ts, beep.ts, theme.ts, styles.css
tests/
  core/                unit and property tests (*.test.ts, *.prop.test.ts)
  server/              API tests
README.md  LICENSE  package.json  tsconfig.json  vite.config.ts  render.yaml
```

## Conventions

- Files are kebab-case (`file-store.ts`). Types and classes are PascalCase. Functions and variables are camelCase. Constants are UPPER_SNAKE_CASE.
- One module per concern. `src/core` imports nothing from `src/server`, `src/store`, or `src/web`.
- Tests mirror source paths: `src/core/batching.ts` is tested in `tests/core/batching.test.ts`; property tests end in `.prop.test.ts`.
- Batch keys are `YYYY-MM-DDTHH:MM` in pager local time; urgent batches are `urgent:<messageId>`.
- Commit messages: English, imperative, no em or en dashes.

## Where things live

- Specs: `.kiro/specs/ghostpager/`
- Steering: `.kiro/steering/`
- Hooks: `.kiro/hooks/`
- MCP settings: `.kiro/settings/mcp.json`
- Custom agent: `.kiro/agents/digest-triage.json`
- Docs for judges: `README.md`, `docs/KIRO_USAGE.md`, `docs/DEMO_NOTES.md`
