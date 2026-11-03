---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Open the local editor and browse existing comics

## Goal

Start the local editor, see comic cards with titles and latest generated artwork, and open an existing comic.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Reuse tools/comic/mainMenu.ts, scaffold.ts, panels.ts, status.ts and stage artifact helpers. Keep the local editor separate from the public static Astro website.

Dependencies: None.

## Requirements

1. Add a local webserver entry point and minimal browser UI for the Image Creator. Keep this separate from the public static Astro site in `website/`. Read comics from `comic_src`, using `panels.json`, `status.json`, and existing artifact naming helpers. Show a useful placeholder when no artwork exists and readable errors for malformed comic data. Serve comic assets through paths restricted to the intended comic/reference roots. Document the user-run launch command; agents must not start long-running servers.

## Implementation Plan

Build a minimal local server and browser catalog with constrained asset routes, then connect comic opening. Reuse schemas and artifact naming helpers.

## Testing Plan

With fixtures containing finished, unfinished, image-free, and malformed comics, verify the browser shows the correct cards and opens the selected comic without one malformed comic breaking the list. Verify asset requests cannot escape their allowed roots. Run focused route/data tests and the new UI's applicable build/type checks.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation outcome

- Actual workspace root is `comic_src`; reuse `COMIC_SRC_DIR` from scaffold.ts.
- Reused `loadPanels`, `readStatus`, and existing background, character, source,
  speech, color, sketch and full-strip artifact names. No CLI mutation behavior
  is invoked by this read-only slice.
- Added a loopback-only Node HTTP entry point with server-rendered catalog and
  selected-comic views; separate from `website/`.
- Test observables: router response status, rendered user-visible HTML and link
  destinations, exact image bytes, and rejection of unauthorized filesystem paths.
  Tests do not inspect implementation source.
- Launch and architecture: `agent_docs/deep_dives/local_comic_editor.md`.

## Verification results

- Red: `npx vitest run tools/comic/tests/editor.test.ts` — all 3 failed on the
  explicit unimplemented router stub.
- Green: same command — 3 passed, covering finished/unfinished/image-free and
  malformed comics, comic opening, PNG responses, traversal and junction escape.
- `npm run comic:editor:check` — passed.
- No long-running server started. Live visual walkthrough is reserved for the
  user-managed server: `npm run comic:editor`, open http://127.0.0.1:4310,
  select a comic, return to the catalog and refresh after external edits.
- No heavy test suite is configured; fixture route tests cover this read-only
  behavior without image generation.
- Regression: `npx vitest run tools/comic/tests` — 19 files, 192 tests passed.
  An initial run revealed tied fixture modification times; explicit timestamps
  now test latest-artifact selection deterministically, including regeneration.
  External panels.json edits are also observed on the next request.
- `scripts/work_dot_bat/update-project-structure.sh` — succeeded (+0/-0;
  generator currently discovers no additional entries for the untracked files).
