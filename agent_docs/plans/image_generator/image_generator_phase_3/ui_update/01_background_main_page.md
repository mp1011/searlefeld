---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# Background Editor: Simplified Main Page

## Goal
On the Background stage the user sees only the generated panel background image (if any) and the reference image selector. Below the image are three buttons: [Edit Crop], [Edit Layers] and [Approve Panel Background]. No other images (flattened preview, full reference, comparison) appear on this page.

## Context
- `tools/comic/editor/panelView.ts` (stage 4 branch, ~lines 45-59) currently renders the crop editor inline plus a "Flattened preview" and a "Crop from reference" link; `cropEditorHtml` lives in `backgroundCrop.ts`; layer blur UI is in the background stage views.
- The Edit Crop / Edit Layers pages are built by subtasks 02 and 03; this subtask only adds the buttons as links to `?panel=N&stage=4&edit=crop` and `&edit=layers` (the `edit` query param is the shared contract for those subtasks).
- The existing approve form and its enabled/disabled rule are kept, relabelled "Approve Panel Background".

## Requirements
1. Stage 4 main page shows exactly one image (the rendered panel background, when it exists) plus the reference selector.
2. Buttons [Edit Crop], [Edit Layers], [Approve Panel Background] appear below the image.
3. Approve keeps its current disabled rules and approved indicator.
4. Without `edit`, no crop rectangle UI, blur sliders, or secondary images are on the page.

## Implementation Plan
Extract a `backgroundMainView` function from the stage-4 branch of `panelView.ts`; dispatch on the `edit` param (`crop`, `layers`, else main). Stub the two edit routes to the main page until 02/03 land.

## Testing Plan
- Render the stage-4 page for a comic fixture with a generated background: the HTML contains exactly one `<img>` in the stage art, a reference `<select>`, and three controls labelled Edit Crop, Edit Layers, Approve Panel Background, in that order after the image.
- Fixture without a generated background: no `<img>`, buttons still present, Approve disabled.
- Edit Crop/Edit Layers hrefs carry the `edit` param.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
