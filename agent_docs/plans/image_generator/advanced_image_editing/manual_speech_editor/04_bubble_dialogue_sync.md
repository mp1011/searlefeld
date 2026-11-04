---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# Keep speech bubbles in sync with dialogue changes

## Goal
When the user edits a panel's dialogue, the bubbles follow sensibly. If a line's text changes, its bubble stays where it was and only re-sizes or re-wraps. If a speaker is added, a bubble appears in the default position. If a speaker is removed, that speaker's bubble is dropped. The speech editor never shows bubbles that don't match the current dialogue.

## Context
- Parent: [plan.md](plan.md). Depends on [01_code_drawn_bubbles.md](01_code_drawn_bubbles.md). It can be done in parallel with 02 and 03.
- Dialogue is edited in the panel form (stage 3, "Edit dialogue" link in `editor/panelView.ts`). Saving the panel form rewrites `panels.json`.
- Bubbles are matched to speakers by `speaker` name. If a character appears twice in one panel, match by order of appearance among that speaker's lines.
- When a line's text changes, keep the box's position. Grow the box (within panel bounds) or re-wrap if the new text no longer fits.

## Requirements
1. Changing only the text of a line keeps that bubble's box position and tail tip. The box grows if needed so the text fits, and is clamped to the panel.
2. Adding a speaker with dialogue adds a bubble for them using the 01 default placement, without moving the existing bubbles.
3. Removing a speaker, or clearing their dialogue, removes their bubble.
4. Renaming a speaker counts as removing one speaker and adding another.
5. Opening the speech position editor or generating speech always works from bubbles that match the current dialogue, even if `panels.json` was hand-edited and the two are out of sync.

## Implementation Plan
Add a pure `reconcileBubbles(panel, panelSize) → bubbles` function next to the 01 layout code. Call it when the panel form is saved, and again at the start of speech generation and of the 02 editor route, as a safety net.

## Testing Plan
- A panel with two bubbles, where speaker A's text is made much longer: A's box keeps its x/y and gets taller or wider, and B's bubble is unchanged.
- A third speaker is added: there are three bubbles, the first two are byte-identical to before, and the new one is in the default position.
- A speaker is removed: that bubble is gone and the rest are unchanged.
- A `panels.json` that was hand-edited to have an extra stale bubble: generating speech renders only the bubbles for the current dialogue.
- Saving the panel form through the editor route persists the reconciled bubbles.

## Verification Plan
- `scripts/work_dot_bat/run-checks.sh` passes.
- In the editor, position bubbles, edit one line's wording, regenerate speech, and see that bubble stay put while the others are unchanged.
