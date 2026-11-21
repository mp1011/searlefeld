---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# Background Measurement Page: Reference Character

## Goal
On the Background Measurement page the user can add a reference character in either pose and drag them around the image. The silhouette is resized live from the floor quad, so the user can judge whether the scale looks right and fix the quad if it doesn't.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`. Depends on `01_character_sizes_and_silhouettes.md` (config + silhouettes) and `02_background_floor_editor.md` (floor math + page).
- The silhouette's anchor is the bottom-centre of its trimmed image (the feet, or the seat base for sitting). Its pixel height = `heightCm × pxPerCmAt(scale, anchor)`, and its width follows the silhouette's aspect ratio. `pxPerCmAt` comes from subtask 02: it uses the vertical reference and horizon when calibrated, and the floor-width estimate otherwise.
- The reference character is a viewing aid only and is **not** saved to the scale JSON.

## Requirements
1. An "Add reference character" control picks a character and pose (standing/sitting) from the sizes config. More than one reference may be added, and each one can be removed.
2. Dragging a reference moves its anchor. Its displayed height updates continuously from the current (possibly unsaved) quad and vertical reference.
3. Moving a quad corner or a vertical-reference handle, or editing the reference's cm, rescales the characters already placed, live.
4. A label near each character shows its name, its computed height in px, and "(estimated)" when the scale is not calibrated.
5. An anchor dragged above the horizon is clamped to just below it. The character must not invert or grow without bound.
6. A missing silhouette for the chosen pose shows a message with a link to the Character Sizes page, instead of a broken image.
7. With no quad defined yet, references cannot be added, and the page says why.

## Implementation Plan
- Extend the page's external script and reuse the shared floor math from subtask 02. Keep the "height in px at anchor" function in the shared math so subtask 05 uses the identical calculation.

## Testing Plan
- Pure function `silhouetteBox(anchor, heightCm, aspect, scale)`: on a trapezoid floor, moving the anchor towards the far edge strictly reduces the returned box height. The box bottom-centre always equals the anchor.
- For a standing and a sitting entry of the same character, the box heights have the ratio `sittingCm / standingCm`.
- With a calibrated scale: a character whose height equals the vertical reference's cm, anchored at the reference's base, gets a box height equal to the reference's pixel length (±1 px).
- Above-horizon anchor: `silhouetteBox` for an anchor above the horizon returns the clamped box. Its height is positive and no larger than the box at the clamp line.
- Page render: with a saved scale and existing silhouettes, the HTML contains the character/pose picker listing the configured characters. Without a scale file, it contains the "define the floor first" message and no picker.

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- The user adds Roko and Ailan to the couch view. Dragging them back makes them shrink, and Roko is visibly taller than Ailan at the same spot.
