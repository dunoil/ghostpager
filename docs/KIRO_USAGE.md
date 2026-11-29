# Kiro usage

A per-session record of how GhostPager was built in Kiro Web. Credit figures are the "Est. Credits Used" values the owner read from Kiro Web.

## Sessions

| Session | Tasks | Est. credits | Session URL |
| --- | --- | --- | --- |
| Spec | spec and steering | 1.21 | https://app.kiro.dev/session/3c346006-5ab3-40b6-b065-b0fedd79dc6c |
| A | 1 to 4 | 5.80 | https://app.kiro.dev/session/3c346006-5ab3-40b6-b065-b0fedd79dc6c (same thread as the spec session) |
| B | 5 to 7 | 8.60 | https://app.kiro.dev/session/f5f90088-f7e3-4da1-8908-169aa4591e6f |
| C | 8 to 10 and five fixes | 10.31 | https://app.kiro.dev/session/fb0ac7f2-1997-4782-8923-eff74cf36d68 |
| Session 4 | 11 to 13 | 3.59 (main work up to 5c191b4) | https://app.kiro.dev/session/de1e2492-6ebf-4ffe-a42a-4abeff4a850c |

### Spec session

Built the spec and steering files: 9 files under `.kiro/`. Commit `8434955d92a21235a1e8cb426d2ab9ee7884c6b5`. Est. Credits Used: 1.21.

### Implementation session A (tasks 1 to 4)

Same session thread and URL as the spec session. Scaffold and types, config, HTTP helper, store. 112 tests on the node:test stand-in. Commit `998700ac036632f2b957c41e40be08da7e9620bb`. Est. Credits Used: 5.80.

### Implementation session B (tasks 5 to 7)

Batching and urgent logic, digest builder, API with rate limiting and scheduler. 222 tests on the stand-in. Commits `001c524` (task 5), `3665363` (task 6), `30e34cb` (task 7). Est. Credits Used: 8.60.

### Implementation session C (tasks 8 to 10 plus five fixes from the B review)

Commits `3a81845` (five fixes), `1e89675` (task 8, the web app), `1aefaa2` (tasks 9 and 10, property and web tests). 268 tests on the stand-in. Est. Credits Used: 10.31.

### Current session (session 4, tasks 11 to 13)

Task 11 added the rules check script and `npm run rules:check`. Task 12 added `render.yaml`. Task 13 wrote the README and the two docs files. Commits `be853ad` (task 11), `2cf1339` (task 12), `5c191b4` (task 13). Session URL: https://app.kiro.dev/session/de1e2492-6ebf-4ffe-a42a-4abeff4a850c. Est. Credits Used: 3.59. This figure covers the main session work up to commit `5c191b4`. The follow-up that filled in this entry adds a small amount on top, which is not included.

## How Kiro features were used

- **Specs:** requirements, design and tasks in `.kiro/specs/ghostpager/` drove every implementation session. Tasks are ticked only when the work exists.
- **Steering:** `.kiro/steering/product.md`, `tech.md` and `structure.md` held product, stack and layout rules.

## Honest limits

1. **The hooks in `.kiro/hooks/test-on-save.json` never fired in any Kiro Web session** (spec, A, B, C). Tests and typecheck were run by hand in every session.
2. **The MCP fetch server in `.kiro/settings/mcp.json` was never exposed to any session and was never used.**
3. **The digest-triage custom agent at `.kiro/agents/digest-triage.json` was not run as an agent.** Kiro has no way to call a custom agent and the sandbox has no kiro CLI. Its rules were read and applied by hand to `digest.ts` and its tests, and are cited in the file header.
4. **Test counts come from two sources:** the sandbox node:test stand-in, and the owner's real Vitest runs on the VM. The property tests use the real fast-check API and were verified on the VM with real fast-check.
