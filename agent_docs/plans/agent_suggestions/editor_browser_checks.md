---
status: Not Started
---

# GOAL
Add a browser-level check for the Image Creator editor's client behaviour, which is currently verified only by hand.

# Context
`clean_ui` (agent_docs/plans/image_generator/advanced_image_editing/clean_ui/plan.md) made zoomable images explicit
(`img[data-zoom]`). Route tests confirm which images carry the marker and the DOM order of the stage layout. They
cannot confirm that the stylesheet gives only those images the `zoom-in` cursor, that `COMPARISON_SCRIPT` opens the
viewer only for them, or that the stage artwork fits the viewport. There is no DOM or browser library in the repo.
Headless Edge screenshots of rendered pages were used for the one-off manual check.

# Suggestion
Pick a light harness (for example a dev-dependency on `happy-dom`/`jsdom` for the script, or Playwright for computed cursor
and layout). Use it to assert computed `cursor` per image, viewer opening on click, and the artwork's bounding box inside
a 1366×768 viewport.
