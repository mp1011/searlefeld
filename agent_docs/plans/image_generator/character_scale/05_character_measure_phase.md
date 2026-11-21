---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# Character Stage: Measure Phase

## Goal
Before any character in a panel is rendered, the user opens a per-panel Measure step in the Character stage (stage 5). It shows the panel's cropped background with every character in the panel as a correctly scaled silhouette. The user picks standing or sitting for each, drags them into place and clicks "Commit positions". The committed boxes are saved for the render step.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`. Depends on 01, 02 and 03 (sizes, floor math, silhouette box math).
- Decision (user): Measure is **per panel**, covering all its characters at once, and comes before Render. The existing per-character phases (`CHARACTER_PHASES` in `tools/comic/editor/characterMain.ts`: Render, Accepted) are unchanged. The panel's stage 5 main page (`characterMainView`) gains the Measure step.
- The panel's scale comes from the source image's `<name>.scale.json`, re-expressed in panel pixels through `NN_background.json` (`region`) and the panel output size, using `cropScale` from subtask 02.
- Characters not in the sizes config (e.g. Chinese Room) are listed as "not measured" and skipped.
- Revisiting/redoing the background (stage 4 crop change, `revisit.ts`) must delete the panel's measurement, because the boxes would no longer match.

## Requirements
1. The stage 5 panel page shows a Measure section/link. Its state is "Not measured" or "Measured" (with a timestamp).
2. The Measure view shows the panel background with one silhouette per measurable character, each with a standing/sitting toggle. Dragging moves the anchor, and the size follows the floor scale live (same math as subtask 03).
3. Initial anchors come from the previous commit if there is one, otherwise spread evenly along the lower third of the panel.
4. "Commit positions" saves `NN_measure.json` with, per character: name, pose, anchor `{x,y}`, box `{x,y,w,h}` in panel pixels, and height in px.
5. If the source image has no scale file, the view says so and links to its Background Measurement page, and the commit button is disabled. If the scale is not calibrated (no vertical reference), the view shows an "estimated scale" warning with the same link, but commit stays allowed.
6. Anchors outside the floor's projected area (above the horizon) are rejected on commit with a message naming the character.
7. Changing the panel background crop removes `NN_measure.json`.

## Implementation Plan
- Reuse the drag patterns of `characterReposition.ts` (math as shared source text, external script).
- Keep the measure store (read/write/validate) separate from `characterStore.ts` to avoid growing it. The monolith check applies.

## Testing Plan
- Measure store: a written record reads back identically. A record for a different character count, or a corrupt one, reads as "not measured".
- Commit route: posting anchors for a panel with a saved scale writes boxes whose heights equal `silhouetteBox` for those anchors. A sitting pose yields a smaller height than standing at the same anchor.
- Commit route: posting an anchor above the horizon returns 400 naming the character, and no file is written.
- View: with no scale sidecar for the panel's source, the HTML contains the link to that source's measurement page and a disabled commit button.
- Revisit: after re-saving the stage 4 crop for a panel, its `NN_measure.json` no longer exists, and the stage 5 page shows "Not measured".

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- On a comic with a scaled background, the user drags Max and Roko into a panel, switches one to sitting, commits, reloads and sees the same placement.
