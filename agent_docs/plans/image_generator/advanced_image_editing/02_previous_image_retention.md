---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Keep the previous image version

## Goal
When a new image replaces an existing one for the same panel and stage, the replaced version is kept as `*_previous.png`. The user can pick "Previous version" in the comparison viewer to compare the old and new images.

## Context
- Parent: [plan.md](plan.md). It can be built alongside [01_unified_image_actions.md](01_unified_image_actions.md).
- Only one prior version is kept, not a history. Full history/restore is the separate deferred plan `image_gen_ui/10_image_history_followup.md`; do not build retention beyond one file here.
- Replacement happens when a held candidate is published (`publishHeld` in `tools/comic/staged.ts`, called from `EditorJobs.accept`). The CLI review loop (`stages/review.ts`) also replaces files; decide whether the CLI also keeps a previous version and record the decision.
- Stage files are layered (`NN_background.png`, `NN_character.png`, `NN_background_and_character.png`, `NN_speech.png`, `NN_background_character_speech.png`). The kept file is the image the stage view shows, named `<same base>_previous.png`.
- Revisiting a stage deletes that stage's files and dependents (`revisit.ts`). Decide and document whether `_previous.png` survives a revisit. Recommended: it survives, because it is reference-only and never stitched.

## Requirements
1. Accepting a candidate that replaces an existing stage image first moves the existing image to `<base>_previous.png`, overwriting any older `_previous.png`.
2. Accepting the first image for a panel/stage creates no `_previous.png`.
3. Rejecting a candidate leaves both the current image and any `_previous.png` unchanged.
4. Compositing and stitching never read `_previous.png` files.
5. When the file exists, the Compare pane for that panel/stage lists a "Previous version" option that shows it. When it does not exist, the option is omitted.

## Implementation Plan
Hook the rotation into the publish path so it happens together with publishing (rename current → previous, then publish). Add the option to the compare options built in `comparisonOptions`/`panelView`, with a cache-busting URL like the other assets.

## Testing Plan
With a fake Codex producing distinguishable solid-colour images (red, then blue):
- Generate+accept red, then generate+accept blue: `00_background.png` decodes as blue and `00_background_previous.png` decodes as red.
- A third accept (green): the previous image is blue (only one is kept).
- Generate, then reject: current and previous pixels are unchanged.
- GET the stage page after two accepts: the Compare `<select>` contains a "Previous version" option whose URL serves the red image. After a single accept, there is no such option.
- Stitching a comic that has `_previous.png` files gives output identical to stitching without them.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: regenerate a background twice in the editor and flip between the current image and "Previous version" in the full comparison view.
