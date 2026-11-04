---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# Code-drawn speech bubbles with default placement

## Goal
On an inked panel, "Generate speech" draws clean speech bubbles straight from the panel's dialogue, with no AI call. The spelling is exact. The bubbles are stacked along the top of the panel in reading order, and each tail points down toward its speaker's side of the panel.

## Context
- Parent: [plan.md](plan.md). This is the foundation for [02_speech_position_editor.md](02_speech_position_editor.md), [03_tail_repositioning.md](03_tail_repositioning.md), [04_bubble_dialogue_sync.md](04_bubble_dialogue_sync.md) and [05_ai_suggested_positions.md](05_ai_suggested_positions.md).
- **User decision:** code-drawn bubbles *replace* the AI-drawn speech path for inked panels. Remove `speechPrompt`, the Codex call in `stagePanelSpeech` and in the CLI `speechStage` (`tools/comic/stages/speech.ts`), and the key-colour step for speech. The speech tweak (`speechTweakPrompt`) only makes sense for an AI-drawn layer, so remove it or disable it for speech, and say which in the PR.
- **User decision:** bundle a free, openly licensed hand-lettered comic font (for example Comic Neue, OFL). Commit the font file and its licence text next to it.
- Rendering: build an SVG and rasterise it with `sharp` (already a dependency, see `stages/layers.ts`). Turn the text into outline paths with `opentype.js` so the result doesn't depend on fonts installed on the machine. This adds a new dependency.
- Output files and their names stay the same: `NN_speech.png` (transparent layer) and `NN_background_character_speech.png` (composite over `NN_background_character.png`). `revisit.ts` stage 6 invalidation keeps working unchanged.
- Sketch panels (`panel.style === 'sketch'`) don't change.
- Keep the drawing code pure (bubble data plus panel size in, SVG string out). Subtask 02 reuses it for the live preview.

## Requirements
1. `panels.json` panels accept an optional `bubbles` array. Each entry has `speaker` (character name), `box` `{x, y, width, height}` in panel pixels and `tail` `{x, y}` (the tip, in panel pixels). Files without `bubbles` still load and validate. Invalid entries give clear validation errors, the same way `panels.ts` reports other fields.
2. Generating speech for a panel with no saved `bubbles` makes default bubbles: one per character with non-empty dialogue, stacked along the top in reading order. Each tail tip points downward toward the speaker's horizontal position (spread left to right in character order if there is no better signal). These defaults are saved to `panels.json`.
3. Each bubble's text is the speaker's dialogue, exactly as written. Lines wrap to fit the box, and a default bubble is sized to fit its wrapped text within the panel.
4. The speech layer is a transparent PNG the same size as the character image. The composite is that layer over the character image. Both are written by the editor's speech action and by the CLI speech stage.
5. Generating speech makes no Codex call.
6. A panel with no dialogue still gets a fully transparent layer and a composite, as it does today.

## Implementation Plan
Add a `stages/bubbles.ts` module (or similar) with three parts: default layout (panel plus size → bubbles), text wrapping and measuring (opentype.js metrics), and SVG building (rounded/elliptical body, a tail polygon joined to the body, text outline paths). `stagePanelSpeech` and the CLI `generate` call it in place of Codex. Keep the existing staged-temp and inputs-changed checks. Extend the `Panel` type and the validator in `panels.ts`.

## Testing Plan
- A panel with two speakers and no `bubbles`: generating speech writes a layer whose pixels are opaque inside the two default bubble boxes and transparent outside them. `panels.json` then holds two bubbles in reading order, with tails below their boxes. The fake Codex records zero calls.
- Text fidelity: render a known line, then check that the layout function's wrapped lines rejoin to exactly the input string (no dropped or changed characters).
- Wrapping: a long line makes more wrapped lines than a short one, and every wrapped line's measured width fits inside the box.
- No dialogue: the layer is fully transparent and the composite matches the character image pixel for pixel.
- A `panels.json` file without `bubbles` loads. A bubble with a negative width or a missing `tail` is rejected with a message naming the path.
- A sketch panel is still rejected by the UI speech action.
- Update `tests/speech.test.ts` and `tests/editorSpeech.test.ts` to remove the AI-prompt expectations.

## Verification Plan
- `scripts/work_dot_bat/run-checks.sh` passes.
- In the editor, "Generate speech" on an inked panel shows readable bubbles at the top with correct spelling, and no Codex job is started.
