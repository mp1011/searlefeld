---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/plan.md
---

# Generate and refine a character cutout

## Goal

Generate a character cutout from a saved pose and see it in place on the background. Refine it by changing the description and optionally supplying the existing image as a visual reference.

## Context

Depends on **01 · Create and reopen a pose**. Follow the Image Creator image-generation conventions in `agent_docs/03_image_gen.md`. The silhouette placement and selected background establish the intended scale and viewing angle.

## Requirements

1. **Generate** submits the character references, scene and placement context, and user description directly to image generation. The prompt must request a transparent PNG containing only the character at a viewing angle appropriate to the background.
2. **Use Existing Pose Image as Context** adds the current cutout to the request’s reference images when checked and a cutout exists. An initial generation must work without a previous image.
3. Composite the result at the current placement and layer. During regeneration keep the current cutout visible. On success replace it immediately. On failure retain it, show the failure, and allow retry.
4. Saving and reopening the pose restores its generated cutout.

## Implementation Plan

Connect the pose editor to the existing generator. Assemble its inputs from the live editor settings, including the user’s latest description. Keep the displayed cutout available until the new result is ready. Store the cutout with its pose and keep the background available separately for compositing.

## Research

The pose form already posts live anchor coordinates from the shared Character Measurement script. The editor can submit those same fields directly to the existing image handoff. Its five attachment slots fit the background, identity sheet, expression sheet, cast height reference, and optional previous cutout. Reusing the measurement preview places the PNG at its current anchor and keeps the existing layer order.

## Testing Plan

- Use a recording generator to exercise first generation and both checkbox states. Inspect submitted references and prompt, including the selected character, placement, requested output, and latest description. The Generate action should submit without a prompt-review step.
- Return a known transparent fixture. Verify the character appears at the selected placement and that the background shows through its transparent area.
- Hold a second request pending, then fail it. Verify the first image stays visible throughout. Retry with a distinguishable result, observe immediate replacement, then save and reopen to verify the replacement returns.

## Verification Plan

From the repository root, run `npm run comic:editor:check` and `npm test`. The generation scenarios should pass with a controlled generator, including the failure and retry paths.
