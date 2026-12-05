---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/04_integrate_into_comic_editor.md
---

# Choose and position character poses

## Goal

In Place Characters, the author can select saved poses for a panel’s background and drag the characters into the scene.

## Context

Stage four currently opens the measurement controls in `tools/comic/editor/panelView.ts`. The background crop record identifies the source location. The Pose Editor already previews generated cutouts using floor scale, anchor position, and layer order.

## Research

`poseEditor.ts` resolves generated artwork from the source, pose ID, and character. `characterMeasure.ts` serves the shared SVG preview and pointer controls. Extracted foreground layers are full-size transparent images aligned to their source, so the panel preview applies the crop offset and resize to the entire layer.

## Requirements

1. Label the stage and its editor “Place Characters”.
2. Offer every saved pose with a generated cutout for this panel’s background, regardless of the cast listed in the panel description. Display “No poses created” when none are available.
3. Preview multiple selected poses together. Drag each independently using the cropped panel’s scale and the pose’s foreground layer ordering.

## Implementation Plan

Resolve the pose collection from the saved crop source. Reuse the Pose Editor’s cutout lookup and placement geometry. Transform source coordinates and foreground layers into panel space so the preview matches the panel background. Keep panel edits separate from the library pose.

## Testing Plan

Open panels cropped from two different locations and inspect the available pose names. Include a location with no generated cutouts and verify the empty message. Place two cutouts in an offset crop, drag one across the floor and behind foreground furniture, and verify its size and occlusion change while the other stays in place.

## Verification Plan

Run the focused editor and placement tests with Vitest from the repository root. Exercise the drag and selection controls in the rendered editor using the offset-crop fixture.
