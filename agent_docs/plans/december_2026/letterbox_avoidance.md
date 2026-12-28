---
status: Done
---

# Letterbox avoidance for generated comic panels

Status — proposed

## Goal

Detect panel shapes outside the generator's supported range before generation. When reviewing a result, let the user choose exactly which part of the original PNG fills the panel. Preserve proportions and show the final framing before saving.

## Evidence

In `comic_src/008_02`, requests 055 and 057 asked for a 2400 × 600 panel (4:1). Both raw PNGs measured 2172 × 724 (3:1). The artwork occupied roughly 2172 × 543 pixels, with white bands in one result and black bands in the other. Resizing the entire canvas to 2400 × 600 kept the bands and compressed the artwork vertically.

The [OpenAI image edit API](https://developers.openai.com/api/reference/resources/images/methods/edit) documents a 1:3 through 3:1 range. The logs do not identify the exact image model. Treat this range as a generator capability, separate from valid comic layouts.

## 1. Detect unsupported requests and mismatched results

- Use the actual generation target from the request, including the panel basis or full canvas when applicable. Share this calculation with `holdGenerated` in `tools/comic/editor/characterGenerated.ts`.
- Validate positive integer dimensions. For the current generator, flag width > 3 × height or height > 3 × width. Both boundaries are supported. Keep the limit in one place.
- In prompt review, show the requested dimensions, supported range and a short warning that the result may need cropping. Allow generation to proceed. Keep the intended panel dimensions and composition intact.
- Read the returned PNG dimensions before any resize or composite. Compare actual width × target height with actual height × target width. Distinguish a different shape from a different resolution at the same ratio.
- Offer manual adjustment on every shape mismatch and every flagged request, even when the returned dimensions match. Keep it accessible for other opaque panel results with visible borders. A ratio mismatch alone does not prove that padding exists.

## 2. Let the user frame the panel

- Add **Adjust crop** to generated image review alongside the existing choices. Show the complete raw image with a movable crop rectangle locked to the target ratio. Dim excluded pixels and show a live preview of the final panel.
- Start with the largest centered crop that fits. For a wide target, retain the width and trim above and below. For a tall target, retain the height and trim the sides. Use the reduced target ratio to select integer crop dimensions where possible.
- Let the user drag, nudge by one source pixel with arrow keys, zoom in and reset. Display source dimensions, target dimensions and excluded pixels on each edge. Keep the crop inside the source. Map preview coordinates back to source pixels.
- For 2172 × 724 → 2400 × 600, start at x=0, y=90 with a 2172 × 543 crop. The user can move it down one pixel or zoom slightly to remove a residual border. This works regardless of bar colour and allows asymmetric framing.
- Require **Crop and accept** to apply the selection. Cancel returns to review without changing the raw image. Preserve discard and existing acceptance options. Label any stretch option clearly when it changes proportions. Never silently crop artwork.

## 3. Apply the crop before resizing or compositing

- Start with reviewed opaque character scenes, including the flow that produced `008_02`. Trace `characterPromptReview.ts`, `characterGenerated.ts` and `characterScene.ts` for paths that resize or composite before review. Retain the original generated PNG until the user settles the job. For panel basis edits, crop the generated panel before inserting it into the full comic. Never crop the assembled page to a panel ratio.
- Extend the generated action in `actions.ts` and `settleGenerated` in `jobs.ts` with a crop choice and source-pixel rectangle. Bind the selection to the reviewed job and image revision. Recheck current inputs, source dimensions, integer bounds and target ratio on the server. Reject stale or invalid selections without losing the held image.
- Use Sharp to extract the selected rectangle first, then resize once to the exact target dimensions. Use the same framing calculation for preview and publication. Reuse existing previous-image, detail, character record and cleanup handling. Leave transparent extractions and unattended generation outside this manual workflow.

## Verification

- Test 3:1, 1:3, one pixel beyond each limit, square panels, and same-ratio resolution changes.
- Use synthetic 2172 × 724 fixtures with black and white bands and a circular marker. Confirm the accepted 2400 × 600 image has no bands and the marker stays round. Repeat with side bands on a portrait image and uneven padding requiring manual adjustment.
- Check a full-bleed mismatched image and a dark scene. Neither should lose artwork without confirmation. Check cancel, discard, stale submissions and invalid coordinates.
- Replay the two original `008_02` outputs in a scratch comic if available. Verify the preview matches the saved panel and full-detail placement, the previous revision is recoverable, and adjacent panels remain unchanged.
