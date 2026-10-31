---
status: Cancelled
subtask_of: plans/image_generator/composite_approach/plan.md
---

> **Cancelled:** method proved untenable.

# Character layer and mechanical background composite

## Goal
Stage 5 (Character Generation) produces `##_character.png` — the characters alone on a transparent background — and the CLI itself overlays it on `##_background.png` to write `##_background_and_character.png`. The background in the composite is pixel-identical to the approved background, so Codex can no longer introduce unintended changes to it.

## Context
- Current stage: `tools/comic/stages/character.ts` (`characterFileName`, `characterPrompt`); Codex is asked to edit the background directly.
- Image models do not reliably emit real alpha. Decided approach: ask Codex for the characters on a flat, uniform key colour (absent from the cast and the character references, e.g. pure magenta `#FF00FF`), then remove the key colour with a script (`sharp`, already a dependency) to produce the PNG alpha. The implementer may choose a better keying method (soft edge / despill) if it holds up on real output.
- Overlay is done with `sharp` composite in script code — never by an image-gen call.
- Panels without characters: copy the background to `##_background_and_character.png` and write a fully transparent `##_character.png`.
- Sketch-style panels (`panel.style`) must keep working; see `enforceStyle`.
- Filenames: `##_background.png`, `##_character.png`, `##_background_and_character.png` (see `plan.md`).

## Requirements
1. Codex is prompted to draw only the characters (no background, no speech) at the panel's pixel size on a flat key colour, using the existing character reference sheets.
2. A script step converts the result to `##_character.png` with a transparent background and clean edges (no key-colour fringe).
3. A script step composites `##_character.png` over `##_background.png` into `##_background_and_character.png`; background pixels outside the characters are unchanged.
4. The review/tweak/retry menu keeps working; a tweak re-runs keying and compositing.
5. Keying and compositing are plain exported functions, independently testable.

## Implementation Plan
Add `tools/comic/stages/layers.ts` (key-to-alpha + overlay helpers); change `characterPrompt`/`characterStage` to use it. Keep `characterFileName` returning the composite name (downstream stages keep working) and add `characterLayerFileName`.

## Testing Plan
- Unit (vitest, real `sharp` on in-memory PNGs): a 10x10 magenta image with a red 4x4 square → keying yields alpha 0 on magenta pixels and 255 on the square; an anti-aliased edge pixel (red/magenta blend) gets partial alpha with no pink tint.
- Unit: compositing a layer with known alpha over a known background yields the expected blended pixel values; fully transparent areas equal the background pixel-for-pixel.
- Stage test with a fake Codex (pattern in `tools/comic/tests/character.test.ts`): fake writes a magenta-keyed PNG; afterwards `##_character.png` has transparent pixels and `##_background_and_character.png` matches the background where the layer is transparent. A panel with no characters yields a copy of the background and a fully transparent layer.
- Prompt test: `characterPrompt` output requests a flat key-colour background and no speech.

## Verification Plan
- `npm test` from the repo root passes.
- `scripts/work_dot_bat/run-checks.sh` passes.
- Run `npm run comic` on a scratch strip to stage 5 and open the two outputs: the character layer is transparent around the characters; the composite shows an untouched background.
