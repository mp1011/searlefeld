---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# (Optional) AI-suggested bubble positions

## Goal
A "Suggest positions" action asks the AI to look at the panel's character image and suggest a box and tail tip for each bubble. The suggestions replace the default stacking as a starting layout, which the user can still fine-tune in the speech position editor.

## Context
- Parent: [plan.md](plan.md). Optional, and done last. Depends on [01_code_drawn_bubbles.md](01_code_drawn_bubbles.md) and [02_speech_position_editor.md](02_speech_position_editor.md). [03_tail_repositioning.md](03_tail_repositioning.md) makes the tail suggestions editable.
- The AI returns **coordinates only**, never pixels. The bubbles are still drawn by the 01 code, so the text stays exact.
- Run it through the existing Codex job machinery (`editor/jobs.ts`, `ctx.codex.runNonInteractive`), asking for a JSON file in a temp path. Treat the output as untrusted: parse, validate, and clamp it to the panel bounds.

## Requirements
1. "Suggest positions" appears on the Speech stage for an inked panel with a character image and at least one line of dialogue.
2. The prompt names the character image path, the panel pixel size, and the speakers and lines in reading order (as quoted data). It asks for a JSON file with one `{speaker, box, tail}` entry per line, avoiding faces and covering as little of the characters as possible.
3. Valid output replaces the panel's bubbles, re-renders the speech layer and composite, and clears this panel's speech approval.
4. Malformed JSON, missing or extra speakers, or a failed job leave the existing bubbles and images unchanged and show a clear message.
5. Out-of-bounds coordinates are clamped, not rejected.

## Implementation Plan
Add a suggest-positions job: build the prompt, run Codex, read and validate the JSON, run it through `reconcileBubbles`-style validation (see [04_bubble_dialogue_sync.md](04_bubble_dialogue_sync.md) if done), save it, then re-render through the 01 path.

## Testing Plan
- A fake Codex writes valid JSON with two bubbles: `panels.json` holds exactly those boxes and tails, the layer is opaque inside them, and the approval is cleared.
- A fake Codex writes JSON with a box past the panel edge: the saved box is clamped to the panel.
- A fake Codex writes invalid JSON, the wrong speakers, or nothing at all: the error is reported, and `panels.json` and the images are unchanged.
- The recorded prompt includes the image path, the panel size and every dialogue line exactly as written.

## Verification Plan
- `scripts/work_dot_bat/run-checks.sh` passes.
- In the editor, "Suggest positions" on a real panel produces a sensible layout that then opens in the speech position editor.
