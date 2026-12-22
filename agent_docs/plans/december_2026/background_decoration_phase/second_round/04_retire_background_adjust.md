---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/second_round/plan.md
---

# Remove Background Adjust from comic generation

## Goal

Continue through comic generation without a panel-level Background Adjust step, including when reopening older comics.

## Context

The standalone source-background workflow replaces the old stage. Saved comics may still identify it as their current stage or reference previously accepted panel images.

## Requirements

Remove the stage from navigation and progression. Resume a comic saved at the retired stage at the next applicable step. Preserve existing usable panel backgrounds.

## Implementation Plan

Trace stage transitions, saved stage resolution and downstream image selection. Update navigation and compatibility handling together. Keep the standalone editor reachable from home.

## Testing Plan

Advance a new comic through the adjacent stages and verify it proceeds directly to the next applicable step. Reopen an older comic parked at Background Adjust with an accepted panel image and verify it resumes and uses that image downstream. Repeat with an original background and confirm the comic remains usable.

## Verification Plan

Run `npm test` and `npm run comic:editor:check` from the repository root. Both must pass, including the behavior checks above where automated.

## Research and outcome

Navigation IDs are persisted independently of editor view IDs. Retired navigation ID 7 now resolves to Full Background (3); the visible order excludes it and the retired panel view is removed. The existing effective-background resolver preserves valid accepted adjustments and falls back to original backgrounds. Stitch compatibility compares the effective image digests. The home modified-background entry remains available.

## Verification results

Updated navigation and route regressions cover approved background progression directly to Full Background, reopening retired-stage comics with originals or accepted adjustments, and decoded stitched pixels. Existing placement tests now use the six-stage display numbering. `npm test`: 85 files, 677 tests passed. `npm run comic:editor:check`: passed. No server was started; verification uses the request router and real image rendering. No separate heavy suite or verify/run skill is available.
