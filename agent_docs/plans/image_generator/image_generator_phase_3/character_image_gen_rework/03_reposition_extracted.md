---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_image_gen_rework/plan.md
---

# Drag and Resize the Extracted Character

## Goal
Once a character has been extracted, the user can drag and resize the extracted image over the source image, then save. The overlay image is rebuilt at the new position and size, so the user can fix placement without another agent render.

## Context
- Depends on `02_extract_character.md` (extracted file, overlay compositing function).
- Earlier work on the same interaction: the magenta-placeholder "Reposition Character" / "Adjust Position" page (`ui_update/05a_character_page_simplify.md`, `editor/characterPlaceholder.ts`, `character-preview` route in `characterStageView.ts`). Reuse its drag and resize UI where you can. The old positional code may already be gone after subtask 01.

## Requirements
1. When the current image is the extracted version, the Render page has a **Reposition Character** control. It opens an editor where the extracted image can be dragged and resized over the source image, with aspect ratio locked.
2. Saving stores the position and scale on the character entry, and regenerates `##_character_{slug}_overlay.png` with the extracted image moved and scaled. Front background layers are still composited on top.
3. `##_character_{slug}_extracted.png` itself is never changed by repositioning. Repositioning again starts from the saved transform.
4. The Render page shows the updated overlay after saving, and Accept approves that overlay.
5. Running a new extraction, or regenerating the onepass, resets the transform.

## Implementation Plan
Store a transform `{ dx, dy, scale }` relative to the extracted image's own bounds. Add it to the overlay compositing function from subtask 02. Reuse the existing placeholder editor's client-side drag and resize script and its form-post pattern.

## Testing Plan
- Compositing test: given a small extracted image with one opaque block and a transform `{dx: 10, dy: 5, scale: 2}`, the overlay has the block's pixels at the moved, scaled location. The original location shows source pixels.
- Route test: POST the reposition save with a transform. The entry stores it, the overlay file changes, and the extracted file's bytes do not change.
- Page test: GET of the Render page with an extracted image shows the Reposition Character control. GET of the reposition view shows the drag and resize editor, starting at the saved transform.
- Reset test: after a re-extract, the stored transform is cleared and the overlay matches an untransformed composite.

## Verification Plan
- The comic tool test suite passes.
- `scripts/work_dot_bat/run-checks.sh` passes.
