---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/plan.md
---

# Propose and critique a cutout mask

## Goal
Given a background and character-containing source, the user can inspect an automatically proposed mask, critique it in natural language, review revisions, and explicitly approve the exact permitted change region.

## Context
First subtask of `plan.md`. `tools/comic/codex.ts` supplies both proposal and interactive critique sessions. `review.ts` supplies CLI review conventions. Implement an invocable mask-review workflow that can initially operate on existing image inputs and later be called from stage 5.

## Requirements
1. Preserve input images and reject mismatched dimensions.
2. Propose localized regions including characters, held objects, and contact shadows, excluding unrelated background changes. Support holes and disconnected regions.
3. Generate a mechanical translucent overlay with an unmistakable boundary. Log paths for the background, source, mask, and overlay so they can be inspected.
4. Provide critique/revise, approve, and quit/resume actions. A failed proposal or critique session must not grant approval.
5. Keep revisions as inspectable artifacts. Approval records must bind the exact mask, background, and source by content digest and record mask interpretation.
6. Treat the region of positive mask coverage as the full permitted change boundary. Use a documented mask representation and reject malformed, missing, or incompatible outputs.

## Implementation Plan
Create a focused mask-review module and a small CLI entry point for existing inputs, using current Codex and ask/log interfaces. Establish artifact names and metadata that later subtasks reuse. Request only segmentation/mask data; forbid regeneration or overwriting of the source. Render the overlay from validated mask data in code. Revalidate inputs after agent sessions and before approval. Save pending progress and invalidate approval when any bound input changes. Add usage documentation.

## Testing Plan
Use real small images and stub only Codex and terminal input. Exercise proposal, critique with a changed region, overlay alignment, approval, quit/resume, missing output, failed sessions, mismatched dimensions, and changed-input invalidation. Verify overlay pixels visibly correspond to the proposed region and approval digests match the reviewed artifacts. Confirm source and background bytes remain unchanged.

## Verification Plan
Run the focused Vitest suite through `npm test -- <new test path>` and relevant existing comic tests. Invoke the new review entry point with representative images, inspect the overlay, critique a region, approve a revision, and record commands/results. No real generation is required for automated tests.

## Research

- `tools/comic/codex.ts` provides the required non-interactive proposal and interactive critique sessions; each attempt runs in its own directory with private input copies and logs.
- `tools/comic/stages/review.ts` supplies the existing ask/log conventions, but its panel acceptance flag cannot bind artifact content. The standalone review therefore persists separate digest-bound state.
- `tools/comic/stages/character.ts` still uses magenta layers plus optional foreground occlusion. Integration is reserved for subtask 03; the permitted-region mask is separate from foreground occlusion.
- Binary horizontal pixel spans provide explicit coverage, holes and disconnected regions without ambiguities in polygon rasterization. See `agent_docs/deep_dives/mask_review.md` for the versioned representation and artifact contract.

## Implementation and verification results

- Added `maskData.ts`, `maskReview.ts`, `maskReviewCli.ts`, the `comic:mask-review` npm command, and focused behavioral tests.
- Red phase: all 15 initial tests failed against the throwing scaffold. Final focused run: `npm test -- tools/comic/tests/maskReview.test.ts` passed 28 tests. Full comic run: `npm test -- tools/comic/tests` passed 127 tests across 15 files.
- TypeScript: `node node_modules/typescript/bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck tools/comic/maskData.ts tools/comic/maskReview.ts tools/comic/maskReviewCli.ts tools/comic/tests/maskReview.test.ts` passed.
- CLI walkthrough: `node tmp/mask-review-walkthrough.mjs` drove the actual entry point with synthetic 200×150 PNGs and a stub Codex executable. It proposed, quit, resumed without regeneration, critiqued the contact-shadow boundary, and explicitly approved a separate revision. Inspected `tmp/mask-review-demo/walkthrough.png`: tint/boundary aligned with the source, the hole remained uncovered, and the revised mask included the shadow. These ignored local artifacts remain available for review.
- Live Codex segmentation quality was not measured; the CLI walkthrough stubbed Codex. No image generation was performed. The `verify`/`run` skills mentioned by the workflow are unavailable in this session, so verification used the CLI subprocess walkthrough and direct image inspection.
- No heavy-test suite is configured. Existing character, revisit, speech and stitch regression tests passed with the full comic suite.
