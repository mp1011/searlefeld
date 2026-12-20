---
status: Done
---

# GOAL
When placing characters (either main characters or anonymous), the user is only allowed to position their bounding box fully in frame. We need the ability for characters to be drawn partially out of frame.

Anonymous cutouts must also support resizing beyond the panel dimensions.

## Research

Both cutout types use bottom-center anchors in panel pixels. The drag handler and commit route limit those anchors to the panel. The preview and PNG compositor already clip cutouts at the panel boundaries.

## Context

- `tools/comic/editor/characterMeasure.ts` serves the drag script shared by Place Characters and location measurements.
- `tools/comic/editor/panelPlacement.ts` validates and saves panel placements.

## Implementation Plan

Allow out-of-panel anchors during panel placement while the cutout still intersects the panel. Remove the panel-height cap for anonymous cutouts while keeping their minimum height and original aspect ratio. Keep the existing panel crop and perspective sizing for saved poses.

## Testing Plan

Drag each cutout type beyond a panel edge using the served script. Resize an anonymous cutout beyond both panel dimensions. Commit, sample pixels at the clipped edges and reopen the panel to verify the saved coordinates and size.
