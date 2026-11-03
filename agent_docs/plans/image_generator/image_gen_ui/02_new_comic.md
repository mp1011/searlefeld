---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Start a comic from an unused situation

## Goal

Choose Start New Comic, select an unused situation, and arrive at Panel Review after initial descriptions are generated.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Reuse scaffold.ts, stages/panels.ts, codex.ts and fsutil.ts. Scaffolding only creates a template; initial descriptions must be generated before review.

Dependencies: 01_local_editor_and_comic_browser.md

## Requirements

1. Reuse `tools/comic/scaffold.ts` and the generation/validation behavior in `stages/panels.ts`. Match existing comics to situations through `panels.json.source`, using normalized paths. Invoke `codex.runNonInteractive` on the backend. Display pending, failure, and retry states, retaining the new comic folder when generation fails so retry resumes it rather than creating duplicates. Introduce the job interface reused by later generation actions; a page refresh must not launch another job. Serialize conflicting creation/mutation requests.

## Implementation Plan

Connect unused-situation discovery, serialized scaffolding and description generation to a visible backend job. Reuse job status and conflict handling for subsequent stages.

## Testing Plan

With a fake Codex runner, select an unused situation and observe a new comic with populated panels. Used situations disappear from the list. Failed or invalid generation displays an actionable error, and retry uses the same comic. Repeated clicks/refresh do not create duplicate comics or duplicate jobs.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation

- Completed clarity/exploration, test scaffolding, failing tests, implementation,
  automated route verification, regression checks and documentation.
- The editor renders HTML without client JavaScript. POST/redirect/GET and a
  two-second progress refresh preserve that architecture and move users to
  Panel Review when generation succeeds.
- Added `editor/jobs.ts` for persisted jobs and serialized creation/generation;
  `editor/actions.ts` exposes selection, status and retry routes. Existing
  scaffold, atomic-write, prompt, repair and validation helpers are reused.
- Observable tests submit requests, inspect rendered responses and redirects,
  stub non-interactive Codex, and inspect generated files and persisted status.
  They cover duplicate submissions, read-only refreshes, busy conflicts, invalid
  output, process failure, retries and restart recovery.
- No separate heavy suite is configured. Route/service tests cover creation
  with fake Codex; existing editor tests use real PNG fixtures.

## Verification results

- Red: `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorJobs.test.ts`
  failed with two `not implemented` failures before implementation.
- Green: `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorJobs.test.ts tools/comic/tests/editor.test.ts tools/comic/tests/panels_stage.test.ts tools/comic/tests/scaffold.test.ts`
  — 4 files, 21 tests passed.
- `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json`
  — passed. These commands used the installed executable
  `C:/Users/mwpas/AppData/Local/Author Software/nvm/installs/v22.16.0/node.exe`
  because the sandbox PATH does not expose Node/npm.
- `scripts/work_dot_bat/update-project-structure.sh` — passed, no new tree entries.
- A read-only probe of `http://127.0.0.1:4310/new` returned HTTP 404. The running
  user-managed server does not expose these new routes. No server was started
  or restarted, and no live generation was invoked.

## Automated test repair (attempt 1)

- Reproduced the root test failure: 12 website tests failed because the deleted
  root `vitest.config.ts` allowed website tests to execute from the repository
  root, where their build script and relative asset paths do not exist.
- Restored the tracked root configuration, limiting discovery to
  `tools/**/*.test.ts`. Website tests retain their separate configuration and
  run from `website`.
- `node node_modules/vitest/vitest.mjs run` from the repository root:
  20 files, 197 tests passed.
- The same command from `website`: 11 files, 68 tests passed.
- `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json`:
  passed. Used the installed Node executable documented above.

## Manual review

Restart the user-managed server with `npm run comic:editor`. Open Start New Comic,
select an unused situation, observe pending status and the automatic transition
to Panel Review. Refresh during generation to confirm it resumes observation.
Automated tests verify failure and retry without spending model calls.
