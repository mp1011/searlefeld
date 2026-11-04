---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# Speech position editor: move and resize

## Goal
On the Speech stage, an "Edit Speech Positions" button opens a live preview of the bubbles over the character image. The user drags bubbles to new places and resizes them from their corners. The text re-wraps as they go. "Confirm Adjustments" saves the new positions and re-renders the speech layer and composite.

## Context
- Parent: [plan.md](plan.md). Depends on [01_code_drawn_bubbles.md](01_code_drawn_bubbles.md), which provides the `bubbles` data and the pure SVG drawing code. Tail dragging is [03_tail_repositioning.md](03_tail_repositioning.md).
- Because of the user decision in 01, "Confirm Adjustments" re-renders the bubbles with code, not AI. The parent plan's "AI regenerates" wording is replaced by this.
- The preview must use the same drawing code as the saved image so that what the user sees is what gets saved. Ship the drawing/layout module to the browser, or render the preview SVG on the server per change. Pick whichever fits the existing editor build, and note the choice in the PR.
- The CSP forbids inline scripts. Put client code in the served editor script, as `editor/regionView.ts` / the region editor did. Send coordinates in source-image pixels (converted from the displayed size), and have the server clamp and validate them.
- Saving bubbles changes `panels.json`, so this panel's speech approval (`status.accepted['6']`) must be cleared, the same way `revisit.ts` treats other upstream changes.
- Out of scope: adding or deleting bubbles.

## Requirements
1. "Edit Speech Positions" appears on the Speech stage only for an inked panel that has a character image and saved bubbles.
2. The editor shows the character image with every bubble drawn on top, and the user can drag any bubble to move it.
3. Each bubble has corner handles for resizing. The text re-wraps live to fit the new size. A minimum size stops bubbles from collapsing.
4. Bubbles cannot be dragged or resized outside the panel bounds.
5. "Confirm Adjustments" saves the new boxes to `panels.json`, regenerates `NN_speech.png` and the composite, and clears this panel's speech approval. Cancel leaves everything unchanged.
6. The server rejects out-of-bounds boxes, zero-size boxes, or a bubble count/speaker set that doesn't match the saved bubbles, with a clear message.
7. Without JavaScript, numeric x/y/width/height fields per bubble work as a fallback.

## Implementation Plan
Add an editor route that renders the speech-position view and a POST handler that validates and saves the boxes, then calls the 01 render path. The client script handles pointer events for move and corner resize, and redraws the preview through the shared drawing code.

## Testing Plan
- Editor route test: GET on the Speech stage of an inked panel with bubbles shows the "Edit Speech Positions" control. A sketch panel, or a panel with no character image, does not show it.
- POST with moved and resized boxes: `panels.json` holds the new boxes, the regenerated layer is opaque inside the new box and transparent at the old location, and panel 6 approval is gone for that panel only.
- POST with a box past the panel edge, or with a speaker that isn't in the saved bubbles: returns an error message, and `panels.json` and the images are unchanged.
- Layout function: shrinking a box's width increases the wrapped line count for the same text (this is the live re-wrap behaviour the preview relies on).

## Verification Plan
- `scripts/work_dot_bat/run-checks.sh` passes.
- In the editor, drag and resize a bubble, confirm, and see the saved composite match the preview. The speech approval is cleared.
