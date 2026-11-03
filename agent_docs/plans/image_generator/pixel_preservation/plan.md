---
status: Cancelled
plan_order:
  - plans/image_generator/pixel_preservation/01_mask_review.md
  - plans/image_generator/pixel_preservation/02_bounded_composite.md
  - plans/image_generator/pixel_preservation/03_stage_integration.md
---

# Pixel preservation through reviewed cutout masks

## Cancellation

Cancelled in favour of the browser editor (`plans/image_generator/image_gen_ui/`). The mask proposal/review CLI, bounded compositor, composite review, source/mask approval records, `comic:mask-review` script and their tests and docs were removed. Retained because the editor uses them: `fileDigest` (`fsutil.ts`), `decodeStrict` (`stages/layers.ts`), `staged.ts`, `uiCharacter.ts` and UI-only `characterValidity.ts`. CLI stage 5 is back to its keyed-layer behaviour. The requirements below are historical.

## Goal

Composite characters onto the approved background while preserving every decoded background pixel outside a user-approved mask exactly. Automatically propose the mask and let the user critique and revise it before it is used.

## Context

Image generation can change background pixels even when prompted to preserve them. Prompt instructions alone cannot enforce pixel preservation. The character-containing image is therefore a source of pixels to cut out, rather than the final panel.

The existing Image Creator documentation describes character layers, foreground occlusion layers, and script compositing. Before implementation, inspect the current stage 5 behavior and reconcile this workflow with those layers and existing review/invalidation behavior. Preserve foreground occlusion support and downstream speech/stitching compatibility.

The user authorized coding after reviewing this workflow. Repository workflow routing classifies the full change as large; implementation is split into the ordered subtasks below.

## Execution Order

1. [Propose and critique a mask](01_mask_review.md): deliver reviewable mask artifacts and an explicit approval loop for existing background/source images.
2. [Composite within the approved boundary](02_bounded_composite.md): deliver a cutout, composite preview, and exact preservation report from approved inputs.
3. [Integrate character-stage generation and resume](03_stage_integration.md): connect generation, reviews, foreground occlusion, invalidation, and downstream stages.

Each subtask includes its own behavioral tests. Implement in this order; do not mark the parent Ready for Review until all requirements are exercised together.

## Research

- `tools/comic/stages/character.ts` currently requests characters on magenta, generates an optional foreground mask, and calls `keyAndComposite`. It does not retain a full scene source or ask for a character-region mask.
- `tools/comic/stages/layers.ts` keys pixels in place and resizes layers and foreground masks when compositing. The new bounded path must reject incompatible dimensions rather than inherit those resizing semantics. Speech can retain its existing layer path.
- `tools/comic/stages/review.ts` provides per-panel composite acceptance and interactive tweak actions. Accepted panels are skipped on resume; approval validation must happen before that skip for this workflow.
- `tools/comic/revisit.ts` enumerates stage-owned artifacts for deletion. Add the new artifacts and ensure downstream composites and acceptances cannot remain stale.
- `tools/comic/codex.ts` exposes non-interactive and interactive Codex sessions, suitable for proposal and natural-language critique respectively. Image interpretation may produce mask data, but extraction and previews must be mechanical.
- Existing focused regression suites include `character.test.ts`, `revisit.test.ts`, `speech.test.ts`, and `stitch.test.ts` under `tools/comic/tests/`.

## Requirements

0. Show the generated character-containing source for explicit user approval before creating any mask, including foreground segmentation. Offer source tweaks, regeneration and quit/resume. Persist approval bound to the exact source, background and scene settings; source changes require renewed source approval before another mask is created. Existing mask approval cannot substitute for source approval.
1. Keep the approved background and generated character-containing source as separate, unchanged artifacts.
2. Automatically propose a mask covering characters, held objects, contact shadows, and necessary immediate surroundings. Exclude unrelated background changes. Multiple disconnected regions are allowed.
3. Present a translucent colored mask overlay with a clear boundary on the character-containing source. Make the original background and source available for comparison.
4. Let the user critique the proposal in ordinary language, such as “include the chair shadow” or “tighten the boundary around the head.” Revise and redisplay the mask until explicitly approved. Do not silently expand the approved region.
5. Separate mask creation from pixel extraction. AI may help identify or revise a mask, but the cutout must copy pixels mechanically from the source image; it must not regenerate the characters or surroundings.
6. Composite mechanically onto the original background. Every pixel outside the approved mask must be exactly equal to the corresponding original background pixel. Use a lossless output format and compare decoded pixel values, not encoded file bytes.
7. Any feathering must occur entirely inside the approved boundary. The mask overlay must make the full permitted change region clear; blending must have zero influence outside it.
8. Show the resulting composite for separate seam and visual-quality review. Mask approval does not imply composite approval.
9. Retain the source, proposed/approved mask, overlay, and composite as reviewable artifacts. Tie approval to the exact source, background, and mask versions used. Changing any of them invalidates approval and dependent outputs.
10. Never use an unrestricted AI seam-repair result as the final composite. If repair is needed, extract its pixels mechanically through the approved mask; any larger repair region requires a revised mask and renewed approval.

## Implementation Plan

1. Inspect the current character generation, compositing, review, and stage invalidation code. Choose artifact names and integration points consistent with the existing pipeline; document how existing character and foreground layers participate.
2. Keep background generation and character-containing image generation as the inputs to this workflow. Validate matching dimensions and a consistent pixel/color representation before proposing a mask. Reject incompatible inputs rather than silently resizing or recoloring the background.
3. Add automatic mask proposal and preview generation. Favor localized regions that retain contact shadows and necessary interactions with nearby objects. The proposal mechanism remains an implementation choice; evaluate its ability to produce a usable mask without regenerating source pixels.
4. Add an interactive critique/revision loop to the existing review flow. Persist mask revisions and explicit approval. Support resuming a pending review without treating an unapproved proposal as accepted.
5. Extract an RGBA cutout from the source using the approved mask. Blend its edge inward where appropriate, then composite onto an exact copy of the original background. Retain the original background values wherever mask coverage is zero.
6. Generate the composite preview and a preservation check reporting the count of changed pixels outside the approved region. Require zero changes before the composite can be accepted or passed downstream.
7. Allow seam feedback to return to mask revision or source regeneration. Source regeneration requires a new mask review. If localized repair is introduced, enforce the same approved-boundary rules and preservation check.
8. Integrate artifact cleanup, approval invalidation, retry/resume behavior, and downstream output selection with the existing stage system. Update relevant pipeline documentation after implementation.

## Testing Plan

- Use a patterned background and a deliberately different source everywhere. Composite through a localized mask and assert exact decoded pixel equality outside it, while checking that fully covered interior pixels come from the source.
- Check hard edges, inward feathering, disconnected regions, holes, and masks touching image borders. Verify that feathering never changes a pixel outside the approved region.
- Check empty and fully covered masks with explicit expected results, and reject incompatible image/mask dimensions or malformed masks.
- Verify preview overlay alignment and that the displayed boundary encloses the complete region allowed to change.
- Exercise proposal, critique, revision, approval, and composite review through the actual review interface. Confirm that no unapproved mask can advance and that changing the background, source, or mask invalidates approval and dependent outputs.
- Inject an outside-mask pixel change and confirm that the preservation check rejects the output.
- Check that foreground occlusion and downstream speech/stitching still use the accepted composite correctly, and that retry/resume does not reuse stale approval.

## Verification Plan

During implementation, identify and run the repository checks appropriate to the touched Image Creator code. Record the actual commands and results with the implementation.

Perform a representative visual walkthrough: generate a mask proposal, critique it, approve a revision, inspect the resulting composite for seams and retained shadows, and verify zero changed pixels outside the approved mask. Automated pixel equality establishes preservation; human visual review establishes whether the cutout looks acceptable. Neither substitutes for the other.

## Open Implementation Decisions

- Which available segmentation or mask-proposal mechanism best supports automatic proposals and natural-language revisions?
- What inward feather width works for the comic style? Keep this adjustable within the approved boundary; do not assume feathering will fix every seam.
- How should mask artifacts and approval metadata fit the existing stage files and CLI review flow?

These choices should be resolved by inspecting the current implementation and evaluating representative images when implementation is authorized. They do not change the agreed requirement to propose a mask for user critique before compositing.
