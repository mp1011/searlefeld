---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Region editor: draw, prompt, paste, review

## Goal
When an image exists, the user chooses **Edit Region**, drags a rectangle over the image and describes the change. They get back the original image with only that rectangle replaced by the agent's new version. They then Accept it (saved) or Reject it (discarded, and back to drawing with the same rectangle still selected).

## Context
- Parent: [plan.md](plan.md). Depends on [01_unified_image_actions.md](01_unified_image_actions.md) and [02_previous_image_retention.md](02_previous_image_retention.md). Seam fixing is the follow-on subtask [06b_fix_seams.md](06b_fix_seams.md).
- Steps from the parent plan: (1) draw the region with the mouse, (2) write a prompt, (3) the agent generates the **full** image but is told to change only that area, (4) the region from the new image is pasted directly over the original (no blending), (5) Accept / Reject / Fix Seams.
- A script does the paste (`sharp`, as in `stages/layers.ts`), never the image model, so pixels outside the region stay byte-identical to the original. `plans/image_generator/pixel_preservation/` makes the same guarantee elsewhere.
- Drawing needs client-side script. The CSP forbids inline scripts, so add it to the served editor script. Coordinates are submitted in source-image pixels (converted from the displayed size), and the server clamps and validates them.
- The generated prompt must explicitly name the existing image and the region (pixel box) to change.

## Requirements
1. "Edit Region" appears only when the panel/stage has an image.
2. The user can draw, redraw and see a rectangle over the image. Submitting requires a non-empty rectangle and a non-empty prompt. Without JavaScript, numeric x/y/width/height fields work as a fallback.
3. The prompt names the existing image path, the region box in pixels and the user request as quoted data, and requires identical image dimensions.
4. The candidate equals the original everywhere outside the region and equals the agent's output inside it.
5. Accept publishes the result (the old image moves to `_previous.png`). Reject discards it and returns to the drawing step with the previous rectangle pre-selected and editable.
6. The server rejects out-of-bounds or zero-size regions with a clear message.

## Implementation Plan
Add a region-edit job (box + request) that runs the agent on a copy of the stage image, then pastes `extract(box)` of the result onto the original to make the held candidate. Store the last box with the job/editor state so Reject can restore it.

## Testing Plan
A fake Codex writes a solid blue image the same size as a solid red original:
- POST box (100,100,200,150) with a request: candidate pixels are blue exactly inside the box and red everywhere else (sample the corners and the box edges).
- The recorded prompt contains the original image path, `100`, `100`, `200`, `150` and the JSON-quoted request.
- A box beyond the image bounds, or with zero width: 4xx error, and no job starts.
- Reject: the original is unchanged, and the next GET of the region editor has the box fields pre-filled with 100/100/200/150.
- The fake Codex returns a different size: the job fails with a size error and the original is unchanged.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: draw a region on a background in the editor, change an object, accept, and compare with "Previous version".
