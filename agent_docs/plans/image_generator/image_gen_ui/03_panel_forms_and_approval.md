---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Edit and approve panel definitions

## Goal

Read and edit each panel through forms and approve panel descriptions in the agreed order.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Use tools/comic/panels.ts validators and status.ts persistence. Browser panel numbers start at 1; artifact indexes start at 0.

Dependencies: 01_local_editor_and_comic_browser.md; 02_new_comic.md

## Requirements

1. Build the vertical panel list, Full Comic tile, phase bar, and description view. Provide forms for title and panel schema fields: dimensions/layout, background mode/reference/description/foreground, and character identity/action/mood/dialogue. Support editing the character entries within a panel. No website controls for adding, deleting, or reordering panels; no sketch-style controls. Use `tools/comic/panels.ts` validation and atomic saves. Preserve fields the UI does not edit. Reject conflicting saves instead of silently overwriting changes made by a separate Codex session. Read persisted files again on reopening/refreshing the comic.

2. Persist per-panel review acceptance through `status.json`. Approval advances to the same stage on the next panel; once all panels are approved, advance to the first panel of the next stage. Earlier phases remain accessible. Editing an earlier phase leaves later images and approvals intact, as requested; progression must not silently skip a requested revisit because later approvals already exist.

## Implementation Plan

Build the editor shell and validated atomic form saves. Centralize approval navigation while keeping view selection separate from persisted approvals, including explicit revisits.

## Testing Plan

Edit dialogue, staging, references, and layout, save, reopen, and observe the saved values. Invalid input preserves the last valid file and displays errors. An external edit causes a conflict rather than data loss. Approve multiple panels and observe the required panel/stage order after reload. Confirm earlier edits preserve downstream files and approvals.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation

- Completed clarity, exploration, scaffolding, failing tests, implementation,
  automated verification, regression and documentation phases. TaskCreate and
  TaskUpdate are unavailable in this session; phase progress was reported in
  commentary. The existing plan supplied the problem and scope.
- Extended the server-rendered editor with `editor/panelView.ts` and centralized
  save/approval behavior in `editor/panelEditor.ts`. Forms edit title, dimensions,
  layout, background fields and character entries; unrelated fields are merged
  intact. There are no panel count/order or sketch-style controls.
- Shared panels validators reject invalid schema/layout/references before atomic
  replacement. Unique temporary files avoid colliding with external writers;
  revision tokens reject stale saves and approvals. This is optimistic detection,
  not a filesystem transaction with arbitrary external writers.
- Review acceptance persists through status helpers. The browser resume cursor
  remains separate from retained approvals; explicit revisits advance in the
  requested stage without skipping ahead. Earlier edits preserve later files,
  approvals and completed stages. Image approval remains with tasks 4–6.
- Observables are rendered form submissions, HTTP responses/redirects, saved
  panel/status files and retained artifacts. Tests cover actual rendered fields,
  character addition/removal, validation, conflicts, refresh/reopening, stage
  completion and revisits. No source-text assertions or live model calls.

## Verification results

- Red: `npx vitest run tools/comic/tests/editorPanels.test.ts` — five tests failed
  at the explicit `not implemented` scaffolding before implementation.
- Focused green: `npx vitest run tools/comic/tests/editorPanels.test.ts tools/comic/tests/editor.test.ts tools/comic/tests/editorJobs.test.ts`
  — 3 files, 13 tests passed before the final two rendered-form tests were added.
- Final regression: `npx vitest run` — 21 files, 204 tests passed, including seven
  panel editor tests. The root suite includes existing real-PNG editor coverage.
- `npm run comic:editor:check` — passed. No browser bundle is needed for the
  server-rendered entry point; no separate heavy suite is configured.
- Installed Node/work tooling required sandbox escalation. No dependency changes.
- Read-only HTTP probe of `http://127.0.0.1:4310/comics/002_paperclips` returned
  200 but did not contain the save form. The user-managed server still runs older
  code. It was not started/restarted and no real comic was mutated for testing.
  Automated route/form verification is complete; the live walkthrough awaits a
  user-managed server restart.

## Manual review

Restart with `npm run comic:editor`. Open a comic, edit dialogue, staging,
references and dimensions/layout, save and refresh. Approve each panel description
and observe the next panel, then Panel 1 in Background Generation. Revisit Panel
Review and confirm approval stays in that phase until its final panel. Check that
later artwork remains. Full Comic is accessible with an image or pending state.
