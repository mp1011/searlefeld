---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# Background generation and strip layout

## Goal

Crop each panel background, copy reference paths into prompts, and produce the full background with its panel coordinates.

## Context

The current crop and stitch tools already render panel backgrounds and calculate layout. The existing strip prototype uses `comic_full_background.png`.

## Requirements

1. Preserve the per-panel background crop, blur and PNG workflow.
2. Display a selectable repository-relative path for each image in the reference panel.
3. Stitch `full_background.png` using the current geometry and spacing. Save a JSON mapping of panel identity to pixel origin, width and height in that exact image.

## Implementation Plan

Reuse the background renderer and stitch layout. Derive the JSON and image from the same rectangles and keep them consistent across regeneration or failure.

## Testing Plan

Stitch a multi-row strip with unequal panel sizes and distinct colors. Crop the result using the saved rectangles and compare each crop and the intervening spacing with the expected layout. Copy a displayed reference path and resolve it from the repository root.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass.
