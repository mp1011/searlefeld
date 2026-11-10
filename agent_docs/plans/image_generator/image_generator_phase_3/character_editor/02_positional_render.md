---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# Character Stage: Positional Render

## Goal
After confirming Pre-Render, the user can run the Positional Render: the agent draws a flattened image with the character in a magenta tone in the chosen location and layer, and the editor extracts the magenta character as its own placeholder layer and shows both.

## Context
- Depends on subtask 01 (per-panel character JSON, draw region, layer order, prompt).
- The magenta key and keying helpers already exist: `KEY_COLOR_HEX`, `keyAndComposite` in `tools/comic/stages/layers.ts`. Extraction must be programmatic using the magenta colour as a key, not an agent call.
- Prompt building follows `characterScenePrompt` / `characterPrompt` in `tools/comic/stages/character.ts`: pass character reference sheets as actual image inputs and tell the agent the draw region, that background layers at or above the character's layer order must appear in front of it, and to draw the character in a range of magenta tones (so detail stays visible; extraction keys on hue, not one exact colour).
- Use the editor's existing staged/validated generation pattern (`stageCharacterScene` in `tools/comic/editor/characterScene.ts`, `tools/comic/staged.ts`): validate dimensions, no publish on failure.
- `agent_docs/03_image_gen.md` governs character reference inputs.

## Requirements
1. A "Render Positional" action per character (in stage `positional`) runs the agent and shows the flattened magenta image.
2. The magenta character is extracted programmatically into a transparent placeholder layer PNG and shown over the background.
3. The initial placeholder rect is the bounding box of the extracted pixels, stored in the per-panel JSON.
4. A failed or invalid generation leaves previous files unchanged and shows an error.
5. The result can be re-rendered.

## Implementation Plan
Prompt builder, staged generation, pure `extractKeyedLayer(image)` returning layer PNG and bounding box; route and stage-view additions.

## Testing Plan
- Unit: extracting a fixture image with a magenta blob on a non-magenta background yields a layer whose alpha is opaque inside the blob, transparent elsewhere, and the correct bounding box; an image with no magenta yields an error.
- Unit: prompt contains the draw region coordinates, the layer order, and the magenta key colour (fake agent records the prompt).
- Editor route with a fake agent writing a fixture image: POST render produces the layer file and JSON rect, GET shows both images; a fake agent returning a wrong-sized image yields an error and leaves existing files unchanged.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
