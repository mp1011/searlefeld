---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# GOAL
Prevent accidental deletion of comic stages

## Detail
- When the user returns to an previous phase, do not delete later panel files
- returning to any other phase leaves the later phases alone. This means edits to those phases are do not propogate forward unless the user manually goes through each phase

## Example Scenarios
1. User is up to Panel Detail. They return to Panel Review and modify some of the prompts. None of the later stages are affected
2. User is up to Panel Detail. They return to Character Measurement and adjust character positions. Nothing yet happens to later stages. They return to Panel Detail and re-render the scene, which now uses the updated character positions.
3. User is up to Character Measurement. They return to Background Generation. Nothing yet happens to the existing measurement images. They change the background of some panels. They return to Full Background to regenerate the new stitched background. Then they return to Character Measurement and adjust based on the new background image.

## Research

The six-phase browser editor deleted later outputs and approvals on breadcrumb returns. Saving a background crop also deleted saved character positions. Panel Review reconciled Speech placements on save, and approving a silent character scene could overwrite previously rendered Speech.

## Context

- `tools/comic/navigation.ts` controls breadcrumb navigation and the generation epoch.
- `tools/comic/editor/backgroundCrop.ts` and `tools/comic/editor/panelEditor.ts` handle stage edits and approvals.

## Implementation Plan

- Preserve artwork, saved editing state, and approvals when returning through the browser breadcrumbs. Keep the generation epoch check.
- Limit a crop save to background data and its own approval. Preserve Speech placement data on Panel Review saves and preserve existing Speech output when reapproving a silent character scene.
- Use the existing explicit generation actions to pick up changes from previous stages.

## Testing Plan

- Exercise the navigate, crop, and approval routes and compare downstream files and approvals before and after edits.
- Change dialogue and verify saved bubble placements persist until Speech reconciliation.
- Exercise explicit full-background and measurement rebuilds and check that a Panel Detail rerender receives the latest measurement guide.
