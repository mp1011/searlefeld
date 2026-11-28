---
status: Done
subtask_of: plans/image_generator/prompt_review/02_character_revisions_and_extraction/plan.md
---

# Review one-pass and extracted character tweaks

## Goal
Users inspect and edit the resolved character revision prompt and all inputs before revising either a one-pass or extracted character image.

## Context
`editor/characterTweak.ts` currently copies source/previous images, launches Codex, validates dimensions and publishes in one call. `characterPromptReview.ts` and the job review state currently assume `OnepassPlan`. Extend the shared lifecycle while preserving existing uncommitted implementation work.

## Requirements
1. Route both tweak branches through persisted preparation and explicit submission
2. Include the previous image as edit target, source scene, placement guide, identity references, requested change, preservation constraints, size/transparency and destination
3. Resolve cross-panel references before review; never append initial-render directions after approval
4. Cancel preserves approved, extracted, overlay, downstream and held mismatch files
5. Failed runs and changed size-repair regeneration requests require fresh review; resize/accept remain mechanical.

## Implementation Plan
Separate retained local preparation from validation/publication, generalize review dispatch only as needed for these operations, and reuse revision/input hashing and duplicate-submission guards. Include rules in preparation; any rule-driven regeneration must prepare another request.

## Testing Plan
Parameterize route-to-recording-launcher tests over one-pass and extracted tweaks. Observe zero generation runs before submission, replacement input preview bytes and exact edited submitted artifacts afterward. Test cross-panel resolution, stale input/context, duplicate submission, malformed preparation, cancellation snapshots, failed retry and wrong-size regeneration review. Verify resize/accept produces no model call.

## Verification Plan
Run focused prompt-review, character tweak, onepass and mismatch tests plus `npm run comic:editor:check`. No server or real image generation.
