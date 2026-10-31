---
status: Cancelled
subtask_of: plans/image_generator/composite_approach/plan.md
---

> **Cancelled:** method proved untenable.

# Speech layer and mechanical composite

## Goal
Stage 6 (Speech) produces `##_speech.png` — speech bubbles only, on a transparent background — and the CLI overlays it on `##_background_and_character.png` to write `##_background_character_speech.png`. Characters and background can no longer change when bubbles are added.

## Context
- Current stage: `tools/comic/stages/speech.ts` (`speechPrompt`, `speechFileName`); Codex currently edits the character image directly.
- Reuse the key-to-alpha and overlay helpers from [character_layer.md](character_layer.md) (`tools/comic/stages/layers.ts`). The key colour must differ from white and black (bubble fill/outline); magenta is fine.
- Bubbles must still point at the speaking character, so Codex is given the composite (`##_background_and_character.png`) as a positional guide, while told to output only the bubbles on the flat key colour.
- Panels with no dialogue: write a fully transparent `##_speech.png` and copy the composite.
- Text must stay exact (the existing `reviewNote` shows expected dialogue; keep it).

## Requirements
1. Codex is prompted to draw only speech bubbles (exact dialogue) on a flat key colour at the panel's pixel size, aligned to the guide image.
2. Keying produces `##_speech.png` with transparent surroundings; white bubble interiors stay opaque.
3. The script composites it over `##_background_and_character.png` into `##_background_character_speech.png`.
4. Review/tweak/retry menu keeps working; dialogue-free panels are handled.

## Implementation Plan
Update `speechPrompt`/`speechStage` to use the shared helpers; add `speechLayerFileName`; keep `speechFileName` as the composite name.

## Testing Plan
- Stage test with fake Codex writing a magenta-keyed image containing a white bubble: `##_speech.png` is transparent outside the bubble and opaque white inside; the composite equals the character composite outside the bubble.
- Dialogue-free panel: `##_speech.png` fully transparent, composite pixel-equal to the input composite.
- Prompt test: `speechPrompt` contains every dialogue line verbatim, references the guide image, and requests a flat key-colour background.

## Verification Plan
- `npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- Manual run through stage 6 on a scratch strip; open `##_speech.png` and the composite.
