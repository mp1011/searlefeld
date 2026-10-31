---
status: In Progress
---

# Pixel preservation through reviewed cutout masks

## Goal

Composite characters onto the approved background while preserving every decoded background pixel outside a user-approved mask exactly. Automatically propose the mask and let the user critique and revise it before it is used.

## Context

Image generation can change background pixels even when prompted to preserve them. Prompt instructions alone cannot enforce pixel preservation. The character-containing image is therefore a source of pixels to cut out, rather than the final panel.

The existing Image Creator documentation describes character layers, foreground occlusion layers, and script compositing. Before implementation, inspect the current stage 5 behavior and reconcile this workflow with those layers and existing review/invalidation behavior. Preserve foreground occlusion support and downstream speech/stitching compatibility.

This plan records the agreed workflow only. Coding has not been authorized in this discussion.

## Requirements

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
