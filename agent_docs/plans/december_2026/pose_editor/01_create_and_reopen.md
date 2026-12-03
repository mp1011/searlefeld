---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/plan.md
---

# Create and reopen a pose

## Goal

From the Image Creator main page, choose a measured background and save a named placement for one character. Reopen it from that background’s pose cards to continue editing.

## Context

Background references live under `agent_docs/comic_notes/reference_images/location`. Character Measurement already handles standing and sitting silhouettes, layer selection, dragging, and depth-based sizing. This first task delivers a usable editor before image generation is available.

## Requirements

1. Add a **Pose Editor** link to the main page. Show a card for every background with scale information, including backgrounds in nested location folders.
2. Selecting a background shows its saved poses as cards and an **Add Pose** action, including when the collection is empty. Each card previews the saved placement on the background, using generated artwork when available and the reference silhouette otherwise.
3. Let the user name the pose, choose one character, select a reference stance and layer, drag the silhouette, and enter a pose description.
4. Save and restore all those values for the selected background. Saving edits updates the same card. Creating a second character’s pose requires a separate **Add Pose** action.

## Implementation Plan

Connect the three views through the editor’s existing navigation and background discovery. Reuse Character Measurement’s placement controls and calculations. Give each saved pose a stable identity so editing its name or sharing a background with another pose cannot overwrite a different record.

## Research

`layerSplitterView.ts` discovers location images recursively. `floorScale.ts`
loads the scale sidecars, and `characterMeasure.ts` supplies the silhouette
preview and drag controls. Standalone poses use source-image coordinates and a
UUID in each background’s pose sidecar.

## Testing Plan

- Open Pose Editor with two measured backgrounds and one unmeasured background. Verify that only the two measured backgrounds are selectable.
- Create a seated character on a layer, drag the silhouette, enter a name and description, and save. Reopen the card and compare the restored controls and silhouette with the saved state.
- Compare the pose card preview with the reopened pose before and after generating artwork.
- Add another pose on the same background, then rename the first. Verify both cards reopen their own settings and neither appears under the other background.

## Verification Plan

From the repository root, run `npm run comic:editor:check` and `npm test`. Both should pass, including the background selection and save/reopen scenarios above.
