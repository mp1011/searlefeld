---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Assemble and view the full comic

## Goal

Finish Speech review, see the assembled comic, and rebuild it after intentionally revisiting panels.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Reuse stages/stitch.ts layoutPanels, stitchComic and COMIC_FILE, plus status.ts. Avoid the terminal final-review loop.

Dependencies: 06_speech_generation.md; 07_reference_comparison.md must finish before MVP review.

## Requirements

1. Reuse `stages/stitch.ts` layout and `stitchComic` to write and display `comic_full.png` in the comic's existing disk folder. Expose assembly as a backend action with visible progress/error/retry and an explicit rebuild action. Complete final status persistence without invoking terminal final-touch prompts or interactive agents. Preserve the established layout and resolution; no new layout designer or export formats. The Full Comic tile remains accessible before completion with an informative pending state. An existing full comic remains intact if a rebuild fails.

## Implementation Plan

Wrap stitching in a backend action with automatic post-Speech assembly and explicit rebuild. Persist completion only after success; preserve previous final output on failure.

## Testing Plan

Assemble real fixture panel images and verify the displayed output has the expected panel placement and dimensions. Complete the browser approval flow from Panel Review through Full Comic using stubbed generation. Reopen the finished comic and observe its image/status. Missing panel images produce a readable error and preserve any previous full comic; retry succeeds once inputs are available.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation

Reused the shared persisted EditorJobs lock/retry flow and atomic `stitchComic`
writer. Added a `stitch` backend action, automatic final Speech approval dispatch,
Full Comic pending/completion/rebuild controls, and versioned final image URLs.
Validation uses explicit ui-full-scene prerequisites; CLI review loops are untouched.
Successful assembly alone records stage 8/completed stage 7. Existing finished
output survives missing or undecodable panel input. Earlier approvals remain.

## Verification results

- Red: new editorStitch tests failed on missing automatic dispatch and rebuild route.
- `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json`: passed.
- `node node_modules/vitest/vitest.mjs run tools/comic/tests`: 26 files, 217 tests passed
  before the final full-flow test was added; final rerun recorded below.
- `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorStitch.test.ts`:
  3 passed, including complete rendered-route flow with stubbed generation and
  decoded real fixture image dimensions/placement, reopening, failure and retry.
- Node resolved explicitly from the installed v22.16.0 directory because sandbox
  PATH did not expose node/npx. No live generation or agent-started server.
- User-managed server at http://127.0.0.1:4310 returned HTTP 200. Visual browser
  walkthrough unavailable: browser inventory is empty and iab is unavailable.
  Automated rendered-route coverage verifies the full user outcome. Manual review
  steps are documented in agent_docs/deep_dives/local_comic_editor.md.
- No separate heavy suite is configured. Dependencies 06 and 07 are Ready for Review.
- Final rerun: TypeScript passed; all 26 comic test files / 218 tests passed.
