---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# Background Measurement Page: Floor Quad Editor

## Goal
For any location reference image, the user can open a Background Measurement page. There they drag the four corners of a floor rectangle over the image, enter its real-world width and depth in cm, see the floor as a perspective wireframe grid, and save it. This is the scale information later used to size characters.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`.
- Source images are `agent_docs/comic_notes/reference_images/location/**.png`. They are listed by `listLocationImages()` in `tools/comic/editor/layerSplitterView.ts`. Panel backgrounds are crops of these (`NN_background.json` → `source` + `region`, see `editor/backgroundCrop.ts`). So the scale data belongs to the **source image**, and panels derive their scale through the crop.
- Decision (user): the floor is a **4-corner quad**. The user places the corners of a real rectangle on the floor (e.g. a rug or a floor patch), in image pixels, and gives its real-world `widthCm` × `depthCm`. A homography maps image ↔ floor (cm) coordinates.
- Storage: a sidecar next to the source, `location/<area>/<name>.scale.json`. Do **not** put it in `location_layers/<...>/`, where `<slug>.json` files are treated as layer metadata.
- **Horizon:** the quad's two pairs of opposite edges meet at two vanishing points, and the line through them is the floor's horizon (the camera's eye height). If both edge pairs are parallel in the image, there is no finite horizon, so skip the horizon line and use the flat fallback below.
- **Vertical scale (decision, user):** a homography alone does not fix heights, so add an optional **vertical reference**. The user marks the base (on the floor) and top of an upright object of known height. Examples: a door at ~203 cm, or the Chinese Room monitor at 126.25 cm bottom / 193.75 cm top, measured from its floor point below it (see `cast-height-reference.md`).
  - With the horizon and a reference: camera height `Hc = refCm × d(base, horizon) / |top − base|`, where `d` is the perpendicular pixel distance to the horizon line. An object `hCm` tall standing at floor point `p` is then `hCm / Hc × d(p, horizon)` pixels tall. This is exact for upright verticals.
  - **Fallback** (no reference, or no finite horizon): take the vertical px-per-cm at a floor point to be the local horizontal px-per-cm there. To measure it, project two floor points 1 cm apart along the world X axis through that point. The page labels this scale "estimated".
  - Upright verticals are assumed throughout (no 3-point perspective).
  - Put all of this behind one function, `pxPerCmAt(scale, point)`, in the pure module, so subtasks 03, 05 and 06 reuse it.

## Requirements
1. The Background Measurement page is reachable for every location image, e.g. a link per image on the layer splitter page and from the editor index.
2. The page shows the image with four draggable corner handles, and width and depth inputs in cm. A Save button writes `<name>.scale.json` with `{ source, quad: [{x,y}×4], widthCm, depthCm, verticalRef?: { base: {x,y}, top: {x,y}, heightCm, label }, origin: "human" | "ai", updated }`.
3. A wireframe grid (e.g. every 50 cm) is drawn in perspective across the quad and extended to the image edges along the floor plane, staying below the horizon. The **horizon line** is drawn as well. Both update live while the user drags.
4. "Add vertical reference" places two draggable handles (base and top) joined by a line, plus inputs for height in cm and a label. The reference can be removed. The page shows whether vertical scale is "calibrated" (reference present and horizon finite) or "estimated".
5. Invalid input is rejected on save with a readable message, and the previous file is left untouched. Invalid means any of these:
   - a non-convex or self-intersecting quad;
   - a non-positive dimension;
   - a reference whose top is not further from the horizon than its base;
   - a reference whose base is above the horizon;
   - a reference with a non-positive height.
6. Reopening the page shows the saved quad, dimensions and reference.

## Implementation Plan
- Pure module (e.g. `tools/comic/floorScale.ts`): `homography(quad, widthCm, depthCm)`, `imageToFloor`, `floorToImage`, `horizon(quad)` (or `undefined` when there is none), `pxPerCmAt(scale, point)`, `isCalibrated(scale)` and `validateScale`. Add `cropScale(scale, region, panelSize)` too: it re-expresses the quad and the reference points in panel pixels after crop and resize. As with `REPOSITION_MATH`, expose the math as source text so the browser script and the server share it.
- Use an SVG overlay over the image for handles and grid, served as an external script (CSP).

## Testing Plan
- Homography: for a square quad mapped to 100×100 cm, `imageToFloor` of each corner returns the matching cm corner, and `floorToImage(imageToFloor(p)) ≈ p` for interior points.
- `horizon`: a symmetric trapezoid whose side edges, extended, meet at y = 100 gives a horizontal horizon at y = 100. An axis-aligned rectangle gives `undefined`.
- `pxPerCmAt` without a reference: on a trapezoid floor (narrower at the top), the value near the top edge is smaller than near the bottom edge. For an axis-aligned rectangle quad, it is constant.
- `pxPerCmAt` with a reference: at the reference's own base point, `refCm × pxPerCmAt` equals the reference's pixel length. At a point twice as far from the horizon, the value doubles. `isCalibrated` is true with a reference and a finite horizon, and false otherwise.
- `cropScale`: a known quad and reference, cropped by a region and scaled 0.5×, come out shifted by the region origin and halved. `pxPerCmAt` at a corresponding point scales by exactly 0.5.
- `validateScale`: it accepts a convex quad, and a valid reference. It rejects each of these with a message:
  - a bow-tie quad;
  - `widthCm: 0`;
  - a reference whose base is above the horizon;
  - a reference whose top is below its base.
- Routes: POST save with a valid body writes the sidecar, and a GET afterwards renders its corner values. POST with an invalid quad returns 400 with the message and leaves an existing file unchanged.

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- The user opens the page for `apartment/couch.png`, drags the corners and sees the grid and horizon follow. They mark the monitor's height as a vertical reference, see "calibrated", save, and reload to see the same quad and reference.
