---
status: Done
subtask_of: plans/image_generator/full_comic_single_panel_edit/plan.md
---

# Draw a character in full-comic context

## Goal

The artist can draw a character while the image model sees the surrounding comic. Accepting the result changes pixels only inside the selected panel, and the next character render sees the accepted artwork.

## Context

This depends on [Generate the full background](01_full_background.md). The stitcher's layoutPanels helper defines the editable rectangle. In the editor, characterOnepass.ts selects panel artwork and placement inputs, and characterGenerated.ts manages held results. Existing downstream character tools consume panel-sized artwork.

## Requirements

1. Build the working comic from the stitched background and current accepted artwork, including earlier characters in the target panel. Supply it as an image input for character drawing.
2. In the reviewed request, identify the selected panel and its pixel bounds on the full canvas. Direct the model to draw only inside those bounds and retain the existing character identity, placement and occlusion guidance.
3. Mechanically extract the selected rectangle from the generated image and paste it onto the working comic used for that request. Preserve every pixel outside that rectangle, including gutters.
4. Keep candidate review and discard available before publishing. On acceptance, make the panel crop available to downstream panel operations and use the accepted artwork for subsequent renders.

## Implementation Plan

Build the full-canvas source from the current reference and accepted panel sources using the same geometry as stitching. Translate panel-local placement guidance into that coordinate system. Include the source and layout in the review's freshness checks. Validate the generated canvas dimensions before cropping. Use Sharp to crop and composite against the reviewed source. Reuse the existing candidate and acceptance lifecycle so discarding or retrying cannot advance the working comic.

## Research

Stitching scales panel artwork to fit inside the gutters. The editor therefore keeps the native crop for future renders and saves a standard-size copy for extraction and other panel tools. The same held-result review can compare the original and composited canvases. The existing Accept Character action remains the character approval step.

## Testing Plan

Use a fake generator with an uneven multirow comic. Inspect its actual input image and request to confirm that an earlier accepted character is visible and that the requested coordinates identify the selected panel. Return a PNG that changes every pixel. After acceptance, compare decoded pixels across the entire canvas with the prior comic and verify that only the target rectangle was replaced. Check that the saved panel image matches the crop and that a second render receives the accepted edit. Exercise discard and a wrong-sized result and verify that neither publishes changes automatically.

## Verification Plan

Run `npm test -- tools/comic/tests/characterOnepass.test.ts tools/comic/tests/editorCharacter.test.ts` and `npm run comic:editor:check`. Include the two-render and pixel-preservation cases in those suites. The tests should pass with an injected generator and exercise the normal review and acceptance entry points.
