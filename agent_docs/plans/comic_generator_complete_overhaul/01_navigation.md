---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# Comic-wide navigation

## Goal

Move through six stages for the whole comic and select any panel to work on within the current stage.

## Context

The editor and CLI currently expose review and revisit behavior. Both need the same progression rules. Panel Review remains the name of the text-editing stage.

## Requirements

1. Remove approvals and per-panel stage tracking. Save valid panel descriptions in `panels.json`.
2. Enable forward navigation when the current stage has its artifact. Background Generation requires every panel background. The first successful Panel Detail edit unlocks Speech.
3. Returning to an earlier stage preserves its artifact and editable inputs, and discards later outputs and associated editing state. Selecting another panel never triggers rollback.

## Implementation Plan

Replace the approval and revisit rules with one comic-wide transition model. Use it for editor actions, CLI commands and reopening a workspace. Prevent pending jobs from restoring artifacts after rollback.

## Testing Plan

Switch panels, reopen the workspace, and verify the current stage. Attempt to advance before and after producing the required artifact. Return from Speech to Measurement and verify the guides remain editable and later artwork is discarded.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass.
