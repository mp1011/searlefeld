---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_editor/plan.md
---

# Background Stage: Per-Layer Blur

## Goal
When the chosen source image has extracted layers, the user gets a blur slider for each layer in the Background stage, sees the flattened result update, and the chosen blur amounts are saved in `background.json`.

## Context
- Depends on subtask 01 (`background.json`, crop render). Layers come from the splitter output: `listLayers(root, source)` in `tools/comic/editor/layerStore.ts`; see `agent_docs/deep_dives/background_layer_splitter.md`. Layers are full-size transparent PNGs; the source itself is order 0.
- Blur must be done in code (e.g. the image library's gaussian blur), never by an agent. The algorithm is free; a blur of 0 means untouched.
- `background.json` `blur` maps layer slug to a number (0 = none). Layers of the source with no entry mean 0.
- Source images without layers: show the crop only, with no blur controls.
- Compositing: blur each layer, draw in ascending `order` over the (unblurred) background, then apply the crop region and scale to panel size.

## Requirements
1. Each layer of the selected source is listed (name, order) with a slider for blur amount (0 to a sensible maximum).
2. A flattened preview reflects the blur amounts and crop; it updates when the user applies changes.
3. "Apply" saves each layer's blur in `background.json` and re-renders the background PNG.
4. A source with no layers shows no blur controls and still crops fine.
5. Blur 0 for every layer renders identically to the plain crop from subtask 01.

## Implementation Plan
Pure `renderBackground(record, layers)` that composites in code; extend the JSON store with the `blur` map and validate values (finite, within range, known slugs); extend the stage view with sliders (strict CSP: use the external client script pattern). The preview can post and re-render, or use a small preview endpoint.

## Testing Plan
- Unit: compositing a fixture background plus one layer with blur 0 equals the plain crop; with blur above 0, alpha at the object boundary is between 0 and 255 and pixels far from the object are unchanged.
- Unit: layers composite in ascending `order` (overlapping fixture layers).
- Editor route: GET the stage for a source with two fixture layers lists both with sliders; for a source with none, no sliders appear.
- POST valid blur amounts writes them in `background.json`; an unknown slug or a negative or non-numeric value is rejected with status 400 and nothing is written.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
