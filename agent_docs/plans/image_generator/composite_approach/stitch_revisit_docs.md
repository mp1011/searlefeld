---
status: Cancelled
subtask_of: plans/image_generator/composite_approach/plan.md
---

> **Cancelled:** method proved untenable.

# Align stitch, revisit, sketch colour and docs with the layered files

## Goal
Everything downstream of the new layered stages keeps working: final stitching uses the composite images, re-running an earlier stage regenerates dependent layers, and the docs describe the new file set.

## Context
- Depends on [character_layer.md](character_layer.md), [speech_layer.md](speech_layer.md), [foreground_mask.md](foreground_mask.md).
- `tools/comic/stages/stitch.ts` reads `speechFileName` (the final composite) and builds `##_color.png` for sketch panels; `tools/comic/revisit.ts` handles editing a previous stage.
- Docs: `agent_docs/plans/image_generator/overall.md` (stage 5/6 filenames and prompts), `agent_docs/02_project_structure.md`, `agent_docs/03_image_gen.md` if they describe the old flow.
- Sketch panels: confirm the colour-version step still works with a mechanical speech composite.

## Requirements
1. Stitching produces the same `comic_full.png` layout from the new `##_background_character_speech.png` files.
2. Revisiting stage 4 (background) or 5 (character) clears all dependent layers, masks and composites (no stale `##_character.png`, `##_speech.png`, or composites left inconsistent).
3. Docs describe the layered filenames and the script-only compositing rule.

## Implementation Plan
Audit `stitch.ts`, `revisit.ts`, `dispatch.ts` for filename assumptions; update invalidation lists; update docs.

## Testing Plan
- Update `revisit.test.ts`: revisiting stage 5 on a strip with all files present removes `##_character.png`, `##_background_and_character.png`, `##_speech.png` and `##_background_character_speech.png`, but keeps `##_background.png`.
- Stitch test: given composite panel files, `comic_full.png` dimensions and a sampled pixel per panel match expectations.

## Verification Plan
- `npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- Manual: complete a scratch strip end to end and inspect `comic_full.png`.
