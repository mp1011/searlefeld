---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# Character Editor: Simplified Main Page

## Goal
The Character stage main page shows only the latest character image generated for the panel. It has an [Edit <character>] button per character in the panel, a [Composite Character Images] button, and an [Approve Panel Character] button that commits the current image.

## Context
- `tools/comic/editor/panelView.ts` stage 5 branch and `characterStageView.ts` currently show multiple images and all phase UIs inline. Phase logic lives in `characterPositional.ts`, `characterPlaceholder.ts`, `characterFull.ts`, `characterStore.ts`.
- The per-character edit page is subtask 05; this subtask links to `?panel=N&stage=5&character=<slug>`.
- "Composite Character Images" triggers the existing compositing/final-render action; reuse it rather than adding a new one.

## Requirements
1. Main page shows exactly one image: the latest generated character image for the panel (none if not yet generated).
2. One [Edit <name>] link per character in the panel.
3. [Composite Character Images] and [Approve Panel Character] buttons; approve keeps its disabled rules.
4. No phase UIs, placeholders or intermediate images on this page.

## Implementation Plan
Extract `characterMainView`; dispatch on the `character` query param between main and edit views (edit view stubbed until 05).

## Testing Plan
- Fixture panel with two characters and a generated image: one `<img>`, two Edit buttons with the character names, Composite and Approve buttons.
- Fixture without image: no `<img>`, Approve disabled.
- Composite button's form action in the HTML targets the existing composite route; a POST test confirms the existing behavior still triggers.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
