---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Preview sketches from the editor

## Goal
From any image stage's action menu, the user can generate a rough preview sketch to check the layout before spending a full generation. The sketch covers either just the current stage ("stage only") or the whole panel ("all stages").

## Context
- Parent: [plan.md](plan.md). Depends on [01_unified_image_actions.md](01_unified_image_actions.md).
- The CLI already has a whole-panel sketch: `sketchPrompt`/`offerPanelSketch` in `tools/comic/stages/sketch.ts`, saved as `NN_sketch.png` and never stitched. The browser editor does not offer sketches, although it already shows `NN_sketch.png` as a panel preview fallback (`editor/app.ts`).
- **Interpretation (confirm with the user):** "stage only" sketches what this stage adds. Background: the room only. Character: background plus characters, no speech. Speech: the full panel. "All stages" is the existing whole-panel sketch (background, characters and speech bubbles).
- Sketches are references only: they must not change the stage image, approvals or stitching. This is separate from the panel `style: 'sketch'` mode, where sketch panels are coloured at stitch time.

## Requirements
1. Stages 4–6 offer "Generate Preview Sketch (stage only)" and "Generate Preview Sketch (all stages)", whether or not an image exists.
2. "All stages" uses the whole-panel sketch prompt. "Stage only" uses a prompt limited to the stage's content, with the same rule that sizes, positions and angles are faithful.
3. The sketch is shown with Accept (keep as a reference) and Reject (delete). Accepted sketches can be selected in the Compare pane.
4. Generating a sketch never changes stage images, approvals or stage progress in `status.json`.

## Implementation Plan
Add a `sketch` job kind with `scope: 'stage' | 'all'` that reuses the held-candidate flow. Add a stage-scoped variant of `sketchPrompt`. Choose file names so a stage sketch and the whole-panel sketch can coexist (for example `NN_sketch.png` for all stages and `NN_<stage>_sketch.png` for stage only).

## Testing Plan
With a fake Codex recording prompts:
- A stage-only sketch at Background: the prompt describes the background and mentions no characters or speech bubbles. An all-stages sketch: the prompt includes the characters and the exact dialogue text.
- After accepting a sketch, `00_background.png` bytes and `status.json` are unchanged, and the Compare `<select>` lists the sketch.
- Reject: the sketch file is gone.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: generate both kinds of sketch at the Character stage and compare them with the current image.
