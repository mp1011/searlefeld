---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/plan.md
---

# Reposition and save the generated character

## Goal

Drag a generated character around the background to judge how it looks at different depths. Save the preferred position and return to it when reopening the pose.

## Context

Depends on **02 · Generate and refine a character cutout**. Character Measurement defines the drag anchor, placement constraints, layer behavior, and scale calculation. Use those same rules for a generated character.

## Requirements

1. Make the composited cutout draggable. Update its position and displayed size during the drag using the selected background’s measurement data.
2. Respect the chosen layer during the preview and on reopening. Moving the cutout uses the existing image without requesting another generation.
3. Dragging previews the new placement. **Save** records the current placement. Reopening restores the last saved placement, including after a subsequent unsaved drag.

## Implementation Plan

Connect the generated cutout to the placement interaction used for the measurement silhouette. Keep the live placement in editor state and persist it through the existing pose Save action. Reconstruct the cutout’s geometry from the saved placement using the same measurement logic.

## Testing Plan

- Move a cutout between two positions at different depths on a measured background. Compare its anchor and scaled dimensions at each position with Character Measurement for the same character, stance, and layer.
- Save the farther placement, preview the nearer placement, and reopen without saving. Verify the cutout returns to the farther placement with its saved scale and layer.
- Drag to the nearer placement again, save, and reopen. Verify the nearer placement returns with the same cutout and that dragging and saving did not invoke the generator.

## Verification Plan

From the repository root, run `npm run comic:editor:check` and `npm test`. The near/far placement, layer, and save/reopen scenarios should pass alongside the existing Character Measurement tests.
