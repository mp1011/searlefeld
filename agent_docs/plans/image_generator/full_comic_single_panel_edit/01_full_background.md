---
status: Done
subtask_of: plans/image_generator/full_comic_single_panel_edit/plan.md
---

# Generate the full background

## Goal

From the Full Comic tab, the artist can assemble and inspect a reference image made from all saved panel backgrounds.

## Context

Backgrounds are prepared one panel at a time. The existing stitchComic helper in tools/comic/stages/stitch.ts accepts custom input names and a separate output name. Its layoutPanels helper defines the pixel rectangles, including gutter insets, used by the final comic.

## Research

The editor job runner already serializes assembly and persists progress and failures. The Full Comic tab reads saved images with versioned URLs. The action router can render the job inside that tab so the previous reference remains available during a rebuild and after a failure.

## Requirements

1. Add **Generate Full Background** to the Full Comic tab. Show the resulting reference there after generation and on reopening the tab.
2. Assemble the saved backgrounds in the current layout, using the final comic's dimensions and gutters. Give the reference its own filename so it can coexist with the published strip and sketch preview.
3. Regeneration must use current panel inputs. When an input is missing, identify the affected panel and retain the previous successful reference.

## Implementation Plan

Follow the Full Comic tab's existing POST action and preview conventions. Call stitchComic with the stage 4 background filename helper and a dedicated output name. Reuse its atomic write so a failed rebuild leaves the last reference available.

## Testing Plan

Exercise the rendered tab and its POST action with distinct solid-color backgrounds in an uneven, multirow layout. Decode the reference and sample panel edges and gutters against expected coordinates. Replace one input and regenerate to observe its new color. Remove another input and check the visible error and the previous reference bytes. Reopen the tab and verify it displays the saved reference.

## Verification Plan

Run `npm test -- tools/comic/tests/editorStitch.test.ts tools/comic/tests/stitch.test.ts` and `npm run comic:editor:check`. The route tests should demonstrate the button, refreshed preview and missing-input recovery. The pixel checks should demonstrate the expected layout.
