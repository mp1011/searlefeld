---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# Character Stage: Move and Resize the Placeholder

## Goal
The user can drag and freely resize the magenta placeholder over a live preview that respects layer order, then press "Confirm Positional" to advance to the Full Render.

## Context
- Depends on subtask 02 (placeholder layer PNG and rect in the per-panel JSON).
- Resizing is free (non-uniform scaling allowed). No agent call happens in this subtask.
- Preview compositing: background layers with order greater than the character's layer order draw over the placeholder (see `renderBackground` from the background editor for layer compositing).
- Strict CSP: external client script.

## Requirements
1. The placeholder can be dragged and resized with handles; it stays within the panel.
2. The preview shows the placeholder under background layers that sit above the character's layer order.
3. The final rect is saved to the per-panel JSON and restored on reload.
4. "Confirm Positional" sets the character's stage to `full`; the user can go back to Pre-Render or Positional.

## Implementation Plan
Pure rect-clamping/validation helpers and a preview compositor in code; client script handling pointer drag and handles; route to save the rect.

## Testing Plan
- Unit: rect validation clamps or rejects rects outside the panel and with non-positive size.
- Unit: compositing a fixture background layer above the placeholder hides the overlapping placeholder pixels; a layer at or below does not.
- Editor route: POST a valid rect persists it and GET shows it; invalid returns 400; confirm moves the stage to `full`.
- Client drag/resize math is extracted to a pure function and unit-tested (dragging by (dx,dy) moves the rect; dragging a corner handle changes width and height independently).

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
