---
status: Ready for Review
subtask_of: plans/december_2026/crowd_generation/plan.md
---

# Carry anonymous placements into Panel Detail

## Goal

Generate Panel Detail with the committed anonymous characters, preserving their appearance, stance and placement while following each placement's panel-specific instructions.

## Context

- Parent acceptance criterion 6. Depends on [Place anonymous characters in a panel](02_place_anonymous_characters.md).
- `tools/comic/editor/characterScene.ts` prepares individual Panel Detail scene requests, including the basic path through `characterPromptReview.ts`. The Full Comic **Generate Character Detail** action builds its own request in `fullDetailRequest.ts`.
- The placement PNG already provides spatial context. Existing reference slots and sheets allow multiple identity images to fit within the image runner's attachment limit.

## Requirements

1. Whole-panel detail requests use the committed placement composite as their spatial guide. The prompt ties each anonymous instance to its identifier, stance, placement or depth and saved instructions. The selected stance artwork is supplied as an identity reference.
2. Apply the same behavior to regenerated panels selected through **Generate Character Detail**. Repeated use of an identifier keeps each placement's instructions distinct. Kept panels retain their existing artwork and continuity instructions.
3. Include anonymous placements for panels with no scripted cast. Older placement records continue through the existing detail flow.
4. Detect changed placement records and stance references when validating a pending generation request. If a required cutout is unavailable, give the user a way to recover by updating and recommitting the placement.

## Implementation Plan

Reuse a committed placement reader from the placement subtask. Feed a shared per-instance prompt formatter and resolved stance references into the panel scene and full-detail request builders. Use coordinates or another stable preview cue to disambiguate repeated identifiers. Add identity images to the existing character reference sheet or slot, deduplicating identical image paths while retaining each instance in the prompt. Keep the generated text editable through review and leave individual named-character rendering scoped to its existing target.

Watch the placement JSON along with the placement PNG so prompt-only edits invalidate a stale review. Include referenced stance image digests in those checks even when the final request uses a generated reference sheet. Keep the established review, stale-result and publication checks.

## Testing Plan

- Prepare a panel with no scripted cast and two committed instances of the same anonymous identifier. Inspect the reviewed prompt for each stance, position, depth and saved instruction. Inspect the rendered reference sheet or captured image runner inputs to verify the correct artwork is attached in both whole-panel generation modes.
- Prepare a full-comic request with a kept panel and two generated panels containing overlapping identifiers. Check that prompts stay with their own generated panels, repeated stance references share a tile, and the kept panel's pixels survive publication through the existing test harness.
- Change only a placement prompt after request preparation and verify the stale request is rejected. Replace a referenced cutout after preparing the review and confirm it requests a fresh review. Remove a required cutout and verify the editor reports the missing input and explains how to recover. Prepare an older pose-only record and verify it still produces its original request and usable preview.

## Research

- The placement record stores a distinct ID and bottom-center anchor for each instance. Layer 0 draws in front of every scene layer. These cues distinguish repeated identifiers on the committed composite.
- Panel Detail and Full Comic already group character references into a slot or sheet. Both can check the upstream stance digests through the same review context used to validate the placement PNG.

## Verification Plan

Run `npm run comic:editor:check` and `npx vitest run tools/comic/tests/anonymousPanelDetail.test.ts tools/comic/tests/characterSceneReview.test.ts tools/comic/tests/editorFullDetailSelection.test.ts`. In a user-managed editor, review an individual panel and a full-comic generation request for the placement instructions and stance references. With live generation available, inspect the resulting detail for identity, approximate position, size, occlusion and the requested action.
