---
status: Ready for Review
subtask_of: plans/december_2026/crowd_generation/plan.md
---

# Place anonymous characters in a panel

## Goal

Place reusable anonymous characters in **Place Characters**, arrange their stance, scale and depth against the panel background, and save per-placement directions for Panel Detail.

## Context

- Parent acceptance criterion 5. Depends on the [anonymous character library](01_anonymous_character_library.md).
- `tools/comic/editor/panelPlacement.ts` writes the panel's placement JSON and PNG. The browser preview comes from `characterMeasure.ts`. `floorScale.ts` and `agent_docs/deep_dives/background_layer_splitter.md` describe the shared stack order and geometry conventions.
- Current placement can short-circuit if the location has no saved poses. An anonymous cutout has its own user-selected pixel size and needs neither a pose nor floor calibration.

## Requirements

1. Offer a dropdown of generated anonymous characters. Selecting a character adds its cutout to the preview with controls for standing or sitting, scene layer and placement instructions.
2. Allow multiple placements in a panel, including repeated use of an identifier with different positions or prompts. Each cutout can be dragged, resized with its aspect ratio preserved, and removed independently.
3. Use the selected scene layer for occlusion and provide an in-front option for scenes with no extracted layers. Preview and committed artwork must agree on stacking, size and position.
4. **Commit positions** saves stance, layer, geometry and instructions with the existing panel placement record and includes anonymous cutouts in the placement PNG. Reopening the panel restores the placements. Older records containing only saved poses still open and commit normally.

## Implementation Plan

Extend the existing placement record with optional anonymous entries keyed by a placement ID distinct from the library identifier. Use panel-pixel geometry and one convention for sizing and anchoring in both preview and server rendering. Reuse background-layer validation and stack order, including when an anonymous cutout is the only selected item. Keep existing saved-pose positioning and floor calibration behavior.

Validate submitted identifiers, stances, layers and finite, bounded geometry on the server. Resolve image paths from library identifiers rather than accepting paths from the form. Keep the current crop and placement checks and include selected cutout revisions when checking for concurrent changes during commit. Report unavailable art and preserve the last saved placement if the update fails.

## Research

Saved poses and anonymous cutouts can share `stackKey`, the crop transform for extracted layers and the bottom-center box geometry. Anonymous cutout height is already in panel pixels, and the width comes from the selected stance's natural aspect ratio. Scene layer values use the existing pose editor convention, which places the cutout immediately in front of the named layer. Order zero places it in front of everything.

## Testing Plan

- Render Place Characters for a panel with no saved poses or calibrated floor and verify a generated pair is selectable. Drive the preview controls with a stance change, layer change, drag and resize. Observe the rendered image geometry and the submitted values.
- Submit two instances of one identifier with different stances, layers and prompts through the placement route. Decode the committed PNG and assert fixture pixels that distinguish the standing and sitting images and show the expected foreground occlusion. Reopen the panel and verify both sets of values are restored.
- Exercise an older pose-only record, an empty commit and a mixed selection with a regular saved pose. Submit unknown identifiers, invalid layers and out-of-range coordinates and verify the error response and unchanged saved PNG and JSON.

## Verification Plan

Run `npm run comic:editor:check` and `npx vitest run tools/comic/tests/panelAnonymousPlacement.test.ts tools/comic/tests/poseEditor.test.ts`. In a user-managed editor, select a stance, drag and resize the cutout, put it behind an extracted layer, then commit and reopen the panel. Check that the composited image matches the preview and the prompt is still editable.
