---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_layer_splitter/plan.md
---

# Splitter Page: Source Picker, Region Selection, Layer Form

## Goal
From the comic editor index, the user opens a "Background Layer Splitter" page, picks a source image, draws a rectangle on it, and fills in a prompt, layer name and layer order.

## Context
- Editor lives in `tools/comic/editor/` (plain `node:http`, strict CSP: no inline scripts). Add a GET branch in `routeEditor` (`app.ts`), a view function, a link in `catalog()` (`views.ts`), and a client script constant served at `/assets/<x>.js` and added to `page()`.
- `regionView.ts` / `REGION_SCRIPT` already implement rectangle drawing with source-pixel conversion; reuse or generalize rather than copy.
- Source images: every image file under `agent_docs/comic_notes/reference_images/location` (recursive). Use `confined()` for path safety; images served like `/assets/references/...`.
- Plan's parent: `plan.md` in this folder.

## Requirements
1. Index page has a link to the splitter page.
2. A dropdown lists all image files under `reference_images/location` (relative paths); choosing one displays it.
3. The user can drag a rectangle on the image; x/y/width/height (source pixels) are shown and editable.
4. Form fields: prompt (textarea), name (required), layer order (integer, required; 0 reserved for the background itself).
5. An "Extract" button posts the form; invalid input (no rectangle, empty name, non-integer order, path outside location dir) is rejected with a clear message.

## Implementation Plan
New `layerSplitterView.ts` + route; reuse region script behavior; POST handler validates and hands off to the extraction job (subtask 02). Until 02 lands, the handler may only validate.

## Testing Plan
- `routeEditor` GET `/` response contains a link to the splitter route.
- GET splitter page, with a temp repo containing two nested PNGs, lists both in the `<select>`; a non-image file is not listed.
- POST validation: each invalid input case returns the expected error status/message; a path like `../x.png` is rejected.
- Rectangle drawing conversion tested via the existing region-script test approach (pure function extracted and unit tested).

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
