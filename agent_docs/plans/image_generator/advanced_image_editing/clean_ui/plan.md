---
status: Ready for Review
---

# GOAL
The image editor UI is functional but the user interface is akward. 

I leave the design to you, but ensure the comic image is easily seen without having to scroll down.

I also notice that the mouseover icon for the Panels themselves is the hourglass, which should only be done for the images within the panels.

# Research
- Route: medium → `small-enhancement-tdd`.
- The editor is server-rendered HTML strings; all CSS lives in one `<style>` block in `tools/comic/editor/views.ts#page`.
- Stage 4–6 panel section renders the full image-action menu (7 forms, several with textareas) **before** the
  stage artwork, so the artwork sits far below the fold. The global `img{max-height:550px}` plus the page header,
  "Refresh or reopen" note, phase bar and section heading push it further down.
- The "hourglass" is the `zoom-in` (magnifier) cursor: `img:not(.full-image){cursor:zoom-in}` applies to every image,
  including the sidebar panel thumbnails, which are inside `<a>` links and never open the viewer
  (`COMPARISON_SCRIPT` skips `im.closest('a')`). The CSS rule and the script's rule disagree.
  The region-drawing image and reference-picker thumbnails also open the viewer on click, which is unwanted.

# Context
- `tools/comic/editor/views.ts` — page CSS, catalog artwork, comic header.
- `tools/comic/editor/panelView.ts` — sidebar, phase bar, stage section layout.
- `tools/comic/editor/comparison.ts` — Compare pane image and the click-to-view script.
- `tools/comic/editor/progressView.ts` — candidate/crop images shown for held jobs.

# Implementation Plan
1. Make zoomability explicit: images that open the full-size viewer render a `data-zoom` attribute
   (stage artwork, full comic, comparison image, candidate, crop original, catalog artwork). The viewer script opens
   only `img[data-zoom]` and the CSS gives only `img[data-zoom]` the `zoom-in` cursor. Sidebar thumbnails, the region
   drawing image and reference-picker thumbnails are not marked.
2. Layout: wider `main`, compact one-line header (back link + title), smaller muted refresh note, sticky sidebar
   with compact thumbnails, stage section renders artwork (or region editor) **first** inside `.stage-view`, then the
   approve button and a compact grid of image actions. Viewer images inside the editor are capped at
   `calc(100vh - 230px)` so the whole image fits on screen.

# Testing Plan
- Render routes with `routeEditor` (existing fixture style) and assert on the rendered DOM:
  - stage artwork appears before the image-action menu in the stage section;
  - sidebar thumbnail images carry no `data-zoom`; stage artwork and comparison image do; no image inside a link is
    marked zoomable.
- Manual: render the page to a static file and screenshot it with headless Edge at 1366×768 to confirm the image
  is fully visible without scrolling.
