---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# Speech bubble tail repositioning

## Goal
In the speech position editor, each bubble has a handle at its tail tip that the user can drag. The tail follows the handle, joined to the nearest edge of the bubble, and the saved image matches the preview.

## Context
- Parent: [plan.md](plan.md). Depends on [01_code_drawn_bubbles.md](01_code_drawn_bubbles.md) (the `tail` field and drawing code) and [02_speech_position_editor.md](02_speech_position_editor.md) (the editor, client script and confirm route).
- The tail's base must be computed from the tip and the box, not stored, so that moving or resizing the bubble keeps the tail joined to it.

## Requirements
1. Each bubble in the editor shows a draggable tail-tip handle.
2. While dragging, the tail redraws live. Its base sits on the bubble edge nearest the tip, and it never crosses the bubble's text.
3. A tip inside the bubble body is not allowed: it is either clamped to just outside the edge or refused with a clear message.
4. Tips are clamped to the panel bounds.
5. "Confirm Adjustments" saves the tails along with the boxes and re-renders the layer and composite.
6. Moving a bubble (from 02) keeps its tail tip where it is in panel coordinates, and the base re-attaches to the nearest edge.
7. The no-JavaScript fallback gains tail x/y fields.

## Implementation Plan
Extend the 01 drawing code with a nearest-edge base calculation: project the tip onto the box perimeter (or ellipse) and build a small base width around that point. Add the tail handle to the 02 client script, and the tail fields to the confirm POST validation.

## Testing Plan
- Geometry: for a box and tips directly above, below, left and right of it, the computed base lies on the top, bottom, left and right edge respectively.
- Render: a tip placed to the right of a bubble gives opaque pixels on the line between the right edge and the tip, and transparent pixels where a downward default tail used to be.
- POST with a moved tail: `panels.json` holds the new tip. A tip inside the box, or outside the panel, is clamped or rejected as the requirements say.
- Moving a box without changing the tail: the saved tip is unchanged, and the rendered tail still joins the bubble.

## Verification Plan
- `scripts/work_dot_bat/run-checks.sh` passes.
- In the editor, drag a tail toward a different character, confirm, and see it pointing there in the saved composite.
