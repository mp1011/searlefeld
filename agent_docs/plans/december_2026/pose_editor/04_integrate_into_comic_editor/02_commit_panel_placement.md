---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/04_integrate_into_comic_editor.md
---

# Commit and reopen panel placement

## Goal

Commit positions saves the arrangement and produces the panel-sized `##_character_placement.png` used in generation.

## Context

Depends on [choosing and positioning poses](01_choose_and_position_poses.md). The panel background already includes its saved crop and layer effects. Stage four currently checks for a comic-wide measurement PNG in `tools/comic/navigation.ts`.

## Requirements

1. Composite the selected cutouts over the panel background using the preview’s scale, clipping, and layer order. Follow the existing zero-based, two-digit panel filename convention.
2. Restore committed selections and anchors when reopening a panel. Recommitting a moved pose replaces that panel’s placement.
3. Allow a background-only commit for an empty scene, including a location without poses. Let the comic advance after every panel has a committed placement.

## Implementation Plan

Save panel-local pose identifiers and positions. Render from the same geometry as the preview, applying foreground occlusion in panel coordinates. Prepare the PNG and placement record before publishing them so a failed render preserves the previous commit. Update stage completion to check panel outputs.

## Research

The placement preview in `editor/panelPlacement.ts` and `editor/characterMeasure.ts` already uses the shared floor scale and depth calculations. The commit can use those calculations with the saved panel background as its base. Legacy conversion can still resume from its recovered measurement strip. The separate Panel Detail subtask covers switching generation to the new placement files.

## Testing Plan

Commit two overlapping cutouts near a panel edge with a foreground layer. Decode the PNG and sample known pixels for occlusion, clipping, and untouched background. Reopen, move one pose, and recommit. Verify the saved positions and pixels agree. Simulate a failed render and reopen the previous commit. In a two-panel comic, check advancement before and after committing the second panel as an empty scene.

## Verification Plan

Run the placement and navigation tests with Vitest from the repository root. Verify the commit through the editor route and read the resulting image from the temporary comic workspace.
