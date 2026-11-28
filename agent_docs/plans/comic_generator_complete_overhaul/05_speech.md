---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# Panel balloon editing and final strip

## Goal

Edit balloons one panel at a time and produce a single lettered comic, `full_comic.png`.

## Context

Depends on the saved geometry and `all_characters.png`. Speech can begin as soon as that artwork exists, even if some panels still show only backgrounds.

## Requirements

1. Retain the existing panel-level balloon controls and editable positions.
2. Map balloon placement into the strip and render over `all_characters.png` without modifying it.
3. Preserve other panels’ lettering when a balloon is edited or removed. The final image uses the strip’s exact dimensions.

## Implementation Plan

Reuse the speech layout and rendering code. Composite the current balloon placements on the shared base artwork whenever the user saves.

## Testing Plan

Place balloons on panels in different rows, reopen, then move and remove one. Verify the other panel is pixel-identical, and that removing a balloon reveals the underlying artwork. Repeat with a panel that has no character edit.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass.
