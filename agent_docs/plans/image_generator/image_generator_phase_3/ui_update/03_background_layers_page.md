---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# Background Editor: Layer Blur Page with Live Preview

## Goal
[Edit Layers] opens a page with a single image that updates in real time as the user changes each layer's blur amount, plus Apply and Cancel buttons that return to the Background main page.

## Context
- Depends on subtask 01 (`edit=layers` route). Blur is stored per layer slug in `background.json` (`blur` map); existing blur rendering is in `backgroundRender.ts` and the layer controls in the background views / `layerStore.ts`.
- Live update: either a client-side preview (canvas filter blur over the layer stack) or a debounced server preview endpoint that renders without persisting; pick whichever reuses the existing renderer with least duplication.

## Requirements
1. Page shows one image only, reflecting current blur settings.
2. Changing a layer's blur input updates the image without a page reload.
3. Apply persists the blur values and re-renders the background PNG, then returns to the main page.
4. Cancel discards edits, persists nothing, returns to the main page.

## Implementation Plan
Layers page view with a slider/number input per layer; preview endpoint (or canvas) driven by the unsaved blur map; Apply posts the map to the existing blur action.

## Testing Plan
- Render `edit=layers` for a fixture with two layers: one `<img>`, one blur input per layer, Apply and Cancel.
- Preview endpoint with blur map {a: 0, b: 8}: returned PNG differs from the {0,0} render only in the pixels of layer b (fixture with sharp-edged layers).
- Apply POST: `background.json` blur map equals submitted values; Cancel leaves it unchanged.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
