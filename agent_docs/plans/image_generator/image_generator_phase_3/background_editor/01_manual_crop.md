---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_editor/plan.md
---

# Background Stage: Reference Dropdown and Manual Crop

## Goal
In the Background stage of a panel, the user picks a source reference image from a dropdown, drags an aspect-locked crop rectangle over it, and applies it. The stage writes a `background.json` in the comic folder plus the cropped, flattened preview image, with no agent involved.

## Context
- Applies only to the Background stage (stage 4, `tools/comic/stages/background.ts`, editor views in `tools/comic/editor/`). Other stages stay untouched.
- Reuse the rectangle-drawing script in `regionView.ts` (generalize rather than copy); add aspect-ratio locking to the frame's width:height (`panelPixelSize`, `COMIC_WIDTH/HEIGHT`).
- Source images: everything under `agent_docs/comic_notes/reference_images/location/` (see `layerSplitterView.ts` for the lister and `confined()` path safety).
- JSON, one file per panel in the comic folder: `{ "source": "apartment/door_open.png", "region": {x,y,width,height}, "blur": {} }` (`region` in source pixels; `blur` is filled in by subtask 02, keyed by layer slug).
- Cropping is done in code (the image library already used by `layerChecks.ts` / stitching), scaled to the panel size.
- Downstream stages keep reading the rendered background PNG (`backgroundFileName`), so it is always re-rendered from the JSON.

## Requirements
1. The Background stage shows a dropdown of all location reference images; choosing one displays it (preselect the panel's existing `background.reference` when it matches).
2. The user can drag a rectangle; it is locked to the panel's aspect ratio. x/y/width/height are shown and the rectangle cannot leave the image.
3. "Apply crop" writes `background.json` (source, region, empty blur) and renders the cropped background PNG for preview.
4. Invalid input (no source, region outside the image, wrong aspect, path outside the location dir) is rejected with a clear message and writes nothing.
5. Re-opening the stage restores the saved source and rectangle.

## Implementation Plan
Pure functions for aspect-lock math and for rendering a crop from a JSON record, plus a store module (read/write the JSON atomically). New POST route in `actions.ts`; view changes in `panelView.ts` / `regionView.ts`. The stage-4 approve flow in `panelEditor.ts` keeps working against the rendered PNG.

## Testing Plan
- Unit: aspect-lock function given a drag from (x0,y0) to (x1,y1) on an image returns a rectangle with the frame ratio, clamped inside the image, for each drag direction.
- Unit: render function given a fixture PNG and a region returns an image of the panel size whose pixels equal the expected crop (a fixture with distinct colored quadrants).
- Editor route: GET the stage lists fixture images in the `<select>`; POST a valid crop writes `background.json` with the expected content and a PNG of the expected size; each invalid POST returns the expected status and leaves no file.
- GET after POST shows the saved source selected and the saved rectangle values.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
