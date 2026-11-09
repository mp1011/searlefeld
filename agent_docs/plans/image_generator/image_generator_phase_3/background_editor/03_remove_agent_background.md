---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_editor/plan.md
---

# Background Stage: Remove Agent-Driven Behaviors

## Goal
The Background stage no longer offers any agent action: no agent-chosen crop, no generating a background from a prompt, no tweaking a background with a prompt. The user only sees the manual picker, crop and blur from subtasks 01 and 02.

## Context
- Depends on 01 and 02 landing first so the stage is never left without a way to produce a background.
- Remove the agent paths in `tools/comic/stages/background.ts` (`generatePanelBackground`, the crop-detect call in `stagePanelBackground`, `backgroundPrompt`, `tweakPrompt`, the agent-driven `description`/`reference` plans), the Generate / Tweak / Edit Region background controls and routes in `actions.ts`, `panelView.ts`, `regionView.ts`, `jobs.ts`, and the related tests (`background.test.ts`, `background_reference.test.ts`, `editorBackground.test.ts`, and the background parts of `editorTweakExisting.test.ts` and `editorRegionEdit.test.ts`). Keep what other stages share (character/speech generation; `resolveReference` if `comparison.ts` still uses it).
- Update docs that mention the old behavior: `agent_docs/02_project_structure.md`, `agent_docs/plans/image_generator/overall.md` and any deep dive on the stage.
- Existing `panels.json` `background.mode` / `description` fields: choose the least disruptive handling (ignore them, do not delete data) and note it in the plan.

## Requirements
1. The Background stage page has no Generate, Tweak or Edit Region control, and the matching POST routes for stage 4 return an error.
2. No code path in the background stage invokes the image-generator agent.
3. Character and speech stages behave exactly as before.
4. Dead code, unused exports and obsolete tests are removed; docs describe the manual workflow.

## Implementation Plan
Delete top-down from the routes and views, then the stage functions, then tests; run the monolith and unused-export checks. Keep the CLI stage handler (`backgroundStage`) working by rendering from `background.json` instead.

## Testing Plan
- Editor route: GET the Background stage page contains no generate/tweak/region form; POSTs to the removed routes for stage 4 return an error status and start no job (job list unchanged).
- Stage handler with a fake runner that fails the test if called: running the Background stage with a saved `background.json` produces the PNG and never calls the runner.
- Regression: existing character and speech editor tests still pass unchanged.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.

## Implementation Notes
- Legacy `panels.json` `background.mode` / `description` / `reference`: kept untouched and ignored by the stage (the crop UI only preselects from `reference`).
- `tweakPrompt` and `resolveReference` stay in `stages/background.ts`: character/stitch/panels/comparison still use them. `background_reference.ts` crop helpers stay for the character/speech reference-crop job.
- CLI handler moved to `stages/backgroundStage.ts` (renders from `NN_background.json` via the shared `renderRecord`); it avoids a cycle with the editor modules.
- Orphaned `offerPanelSketch`, `sketchTweakPrompt`, `sketchFileName`, `listReferenceImages` removed with their tests. The `'background'` job kind stays in the `Job` type only so old `editor-job.json` files still load; retrying one fails with a "manual stage" error.
- Tests: `background.test.ts`, `background_reference.test.ts`, `editorBackground.test.ts` rewritten; generic stage-4-driven editor tests (FixSeams, RegionEdit, TweakExisting, PreviousImage, PreviewSketch, ImageActions, Layout, Review, Stitch, ChooseReference) moved to the character stage. Dropped: the stage-4 "panels.json changed during generation" test (no character equivalent written) and the extra-instructions-on-generate test (field still covered by ImageActions).
- Pre-existing `noUnusedLocals` findings from subtasks 01/02 (`panelNumber` in `backgroundCrop.ts`, `readBackgroundRecord` import in `panelView.ts`) were left alone.
