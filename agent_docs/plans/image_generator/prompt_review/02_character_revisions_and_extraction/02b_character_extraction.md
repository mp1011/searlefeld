---
status: Done
subtask_of: plans/image_generator/prompt_review/02_character_revisions_and_extraction/plan.md
---

# Review character extraction before generation

## Goal
Users review the exact extraction prompt and source image before producing a transparent character.

## Context
`editor/extractCharacter.ts` currently copies the one-pass source, generates, validates alpha/dimensions, composites and publishes in one operation. Depends on 02a's generalized character review dispatch. Retain `frontLayerPaths` and mechanical `overlayComposite` behavior.

## Requirements
1. Extraction enters preparation and explicit prompt review with source/edit-target preview, preservation directions, alpha/size and destination
2. Preparation/cancel never changes extraction selection, transforms, approved artwork, overlays or downstream records
3. Bind submission to relevant source/record inputs
4. Changed retries and correction generations require another review.

## Implementation Plan
Split extraction input retention from generation and publication. Reuse the shared prepared-request lifecycle and resolve rules before review. Validate generation before publishing the extraction, overlay and selected image record; clean only owned temporary files.

## Testing Plan
Use action routes and a recording Codex launcher to inspect preparation versus generation counts and the approved artifact. Edit prompt and replace source reference, fetch replacement preview bytes, then submit. Compare cancellation/failure snapshots of source, existing extracted image, overlay, transform and downstream records. Exercise stale source, restart, duplicate submission, missing alpha, wrong size and explicitly reviewed retry.

## Verification Plan
Run focused prompt-review and character extraction/acceptance tests plus `npm run comic:editor:check`. Use temporary fixtures; no server or paid artwork.
