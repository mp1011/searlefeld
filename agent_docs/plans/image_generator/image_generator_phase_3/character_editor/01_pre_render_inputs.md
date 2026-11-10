---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# Character Stage: Pre-Render Inputs

## Goal
In the Character stage of the comic editor the user, for each character in the panel, sets a layer order, draws a rectangle on the background for the character, and writes an extra prompt. A "Confirm Pre-Render" button advances that character to the next stage, and the user can come back to this stage later.

## Context
- Part of `character_editor/plan.md`. Applies only to the Character stage; Speech, Stitch and other stages are out of scope and must keep working untouched.
- Replaces the old UI flow: full-scene generate/tweak (`tools/comic/editor/characterScene.ts`, `generateCharacterScene`) is removed from the editor. Old CLI stage code in `tools/comic/stages/character.ts` may be left if other code depends on it; the editor must no longer offer the old flow.
- Layer order is an integer referring to the background splitter's layers (`agent_docs/deep_dives/background_layer_splitter.md`, `listLayers` in `tools/comic/editor/layerStore.ts`). The character draws above any background layer whose order is less than or equal to the character's order.
- Output is a new per-panel JSON file in the comic folder (e.g. `NN_character.json`), modelled on the background editor's `background.json`. `panels.json` is not modified. Per character it holds: layerOrder, drawRegion {x,y,w,h in panel pixels}, prompt, and `stage` (`pre-render` | `positional` | `full` | `approved`). Later subtasks add the placeholder rect.
- Strict CSP: use the external client script pattern.

## Requirements
1. Each character in the panel is listed with a layer-order control (integer, limited to valid layer orders of the background's source), a prompt text box, and a draw-region tool.
2. The user draws a rectangle on the background image; it can be redrawn and must lie within the panel.
3. Values persist to the per-panel JSON and are restored on reload.
4. "Confirm Pre-Render" is enabled only once the character has a draw region, and sets the character's stage to `positional`.
5. The user can return a character to Pre-Render from later stages; settings are kept.
6. The old full-scene generate/tweak controls no longer appear in the Character stage.

## Implementation Plan
Pure store module (load/validate/save the JSON, state transitions); route handlers and stage view in the editor; a client script for rectangle drawing over the background image. Follow the structure used by the background editor.

## Testing Plan
- Unit: store rejects a region outside the panel, zero/negative size, a non-integer or unknown layer order; nothing is written on rejection.
- Unit: saving then loading returns the same per-character values.
- Unit: confirm without a draw region is refused; with one it moves the stage to `positional`; going back to Pre-Render preserves the values.
- Editor route: GET the Character stage for a two-character panel shows both characters with controls and no generate/tweak buttons; POST valid values returns success and the next GET shows them; invalid values return 400.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
