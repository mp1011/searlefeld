---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# Background Editor: Crop Page with Apply/Cancel

## Goal
[Edit Crop] opens a dedicated page with two images side by side: the full reference image on the left (where the user draws the crop region) and the cropped output on the right. Crop dimension inputs appear beneath the images. "Apply" commits the crop; "Cancel" discards it. Both return to the Background main page.

## Context
- Depends on subtask 01 (`edit=crop` route). Reuses `cropEditorHtml` / `cropMath.ts` / `backgroundRender.ts` and the existing crop POST action in `actions.ts`.
- The right-hand preview must reflect the in-progress rectangle without persisting it; persistence happens only on Apply.

## Requirements
1. Page shows the reference image (left, drawable, aspect-locked) and the live cropped preview (right).
2. x/y/width/height inputs are shown below both images and stay in sync with the rectangle and the preview.
3. Apply writes `background.json` + rendered PNG (existing validation) and redirects to the main page; invalid input shows the existing error and stays.
4. Cancel redirects to the main page and writes nothing.

## Implementation Plan
Reshape the crop page layout into a two-column view; compute the preview client-side (canvas drawImage of the selected region) so nothing is saved until Apply. Add Cancel as a plain link.

## Testing Plan
- Render `edit=crop` for a fixture: HTML has the reference image, a preview element, four dimension inputs positioned after both, and Apply and Cancel controls.
- POST Apply with a valid region: `background.json` has the region, response redirects to the stage-4 main URL.
- Cancel: `background.json` is byte-identical to before; target is the main URL.
- Invalid region POST: error status, no file change.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
