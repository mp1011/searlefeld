---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# Whole-strip character measurements

## Goal

Place and resize character guides panel by panel and see the placements together on the full strip.

## Context

Depends on the background image and panel rectangle mapping from subtask 2. Existing measurement controls and saved placements provide the editing model.

## Requirements

1. Use the selected panel as the editing area and translate its coordinates using the saved rectangle.
2. Render all current placements over `full_background.png` into one `character_measurements.png`.
3. Preserve placements when switching panels, reopening the workspace or revising another guide.

## Implementation Plan

Adapt the existing guide editor and renderer. Rebuild the shared image from the clean background and saved placements whenever a guide changes.

## Testing Plan

Place guides in two different rows, reopen the comic, then move and resize the second guide. Compare rendered pixels to verify the first guide remains in place and the vacated area shows the clean background.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass.
