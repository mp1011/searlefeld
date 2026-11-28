---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# Panel Detail on shared artwork

## Goal

Prompt an edit for one panel with the whole strip in view and keep all earlier panel work intact.

## Context

Depends on the strip layout and measurement image. The full-comic editing prototype already extracts and replaces a rectangular region.

## Requirements

1. Supply `full_background.png`, `character_measurements.png` and the current artwork to the prompt. Use the full background as the initial artwork.
2. Apply only the selected panel rectangle from the generated result. Store the latest strip as `all_characters.png`.
3. Preserve the latest successful artwork on failures, retries and overlapping requests. Use the shared strip as the source for subsequent edits.

## Implementation Plan

Adapt the full-comic edit path to read the saved geometry and publish the selected region directly into the shared artwork. Check the input state before publishing a delayed result.

## Testing Plan

Use a fake generator that recolors the entire canvas. Edit two panels in sequence, retry one, and compare pixels outside each target rectangle, including gutters. Exercise a failed or stale result and verify the latest successful strip survives.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass.
