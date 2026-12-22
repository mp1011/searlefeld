---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/second_round/plan.md
---

# Generate and approve individual views

## Goal

Refine one view at a time while keeping decorations consistent across camera angles.

## Context

Build on the persisted set. The source geometry must remain suitable for its existing poses and measurements.

## Requirements

Combine global and per-view prompts. Preserve dimensions, angles and positions. Offer generation per view. Keep approved peer views as visual references. Regenerating a view invalidates only its own approval.

## Implementation Plan

Reuse the existing background image edit flow. Add a per-view Use previous image as context checkbox, initially unchecked. Use the original as the edit target unless checked and a previous preview exists. Persist both prompt scopes, checkbox choices, previews and approvals.

## Testing Plan

With a recording generator, approve view A and generate B. Check that B is the edit target and A is a reference. Regenerate B with the checkbox on and off and inspect the target each time. Approve both, regenerate A, then reopen the page. Verify B retains its approval and prompts, A needs review, and the latest previews and choices are restored. Compare generated and source views for geometry during visual review.

## Verification Plan

Run `npm test` and `npm run comic:editor:check` from the repository root. Both must pass, including the behavior checks above where automated.

## Research and implementation

The persisted draft is extended in `tools/comic/editor/backgroundSet.ts`. Per-view actions reuse `ImageRevisionJobs` and its existing reviewed generation, reference attachment resolution, and numbered revision storage. A completion callback merges the result into the latest draft, preserving edits and peer approvals made while generation runs. Interrupted jobs expose a retry message after restart. Source images are never accepted/replaced by these actions.

The recording-generator test observes actual attachment bytes, combined prompts, draft state on disk, and rendered output after reopening. It covers both target choices, approved peer references, regeneration and independent approval retention. Geometry preservation is requested explicitly; source and preview images are displayed together for human visual comparison. No live image generation or browser visual review was performed in this implementation run.

## Verification results

- `npm test`: 85 files, 678 tests passed. The initial sandbox run hit Windows profile lookup errors in two CLI tests; the unrestricted rerun passed.
- `npm run comic:editor:check`: passed.
- The initial failing-test run could not launch because npm was absent from PATH; after locating the bundled runtime, the behavior test passed with the implementation. A pre-implementation red result was not captured.
- Live image generation and visual geometry comparison remain human review steps; no server was started.
