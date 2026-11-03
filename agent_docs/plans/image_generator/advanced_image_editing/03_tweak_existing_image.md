---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Tweak an existing image

## Goal
When a panel/stage already has an image, the action menu offers **Tweak Image**. The user describes adjustments, and the agent produces a new version using the existing image as context. The user reviews the result with Accept/Reject, like any other generation.

## Context
- Parent: [plan.md](plan.md). Depends on [01_unified_image_actions.md](01_unified_image_actions.md) (menu) and [02_previous_image_retention.md](02_previous_image_retention.md) (accepting the tweak keeps the replaced image as `_previous.png`).
- Tweaking already exists for *held candidates* (`EditorJobs.tweak`/`runTweak`, prompt in `tools/comic/editor/tweak.ts` `candidateTweakPrompt`). This subtask extends it to an accepted/published image, started from the stage view without regenerating first. Reuse the prompt shape: the user text is passed as a JSON string under a clear label, and pixel dimensions must not change.
- The generated prompt must explicitly name the existing image as the starting point.
- Layered stages: tweaking the Character or Speech stage must produce the layer file(s) that stage expects (for example a transparent `NN_character.png`), not just a flattened composite. Decide per stage which file the agent edits, re-run the script composite afterwards, and document the choice.

## Requirements
1. "Tweak Image" appears only when an image exists for the panel/stage, and requires a non-empty request.
2. The generated prompt names the existing image path as the image to adjust, includes the user request as quoted data, and requires identical pixel dimensions.
3. The tweak result is held as a candidate (Accept/Reject); the published image is untouched until Accept.
4. Accepting replaces the image and moves the old one to `_previous.png`. A dimension mismatch fails the job with a clear message and leaves files unchanged.
5. Approval follows the existing rule for replacing a stage image: the replaced stage is no longer approved, and dependent stages are invalidated as they are today.

## Implementation Plan
Add a `tweak` job kind (or a mode on the existing image jobs) that copies the published stage image into the candidate folder and runs the tweak prompt on it. It then hands off to the normal held-candidate flow, so Accept/Reject/re-tweak work unchanged.

## Testing Plan
With a fake Codex that records prompts and writes an image:
- Stage page with no image: no "Tweak Image" control. With an image: the control is present.
- POST a tweak with empty text: 4xx error page, and no job starts.
- POST "make the lamp warmer": the recorded prompt contains the published image path and the JSON-quoted request. While held, `00_background.png` bytes are unchanged. After Accept, the new pixels are current and the old ones are in `_previous.png`.
- Fake Codex writes a wrong-sized image: the job reports the size error and the published image is unchanged.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: tweak an accepted background in the editor, compare it against "Previous version", and accept.

## Implementation Notes
- `EditorJobs.tweakImage` (`tools/comic/editor/jobs.ts`) copies the published stage file into `.candidates/<kind>-<panel>/`, holds it as an `awaiting_review` job, and reuses `tweak`/`runTweak`. Route: `POST /comics/<name>/tweak` (fields `panel`, `generator`, `request`). Menu entry lives in `imageActions.ts`.
- Per-stage choice: **background** edits `NN_background.png`; **character** edits the flattened `NN_character.png` (the browser editor's `ui-full-scene` output; Accept rewrites its record). **Speech is not offered**: it publishes a layer plus a composite, and tweaking only the composite would desynchronize them. Follow-up: `agent_suggestions/tweak_speech_layers.md`.
- Test: `tools/comic/tests/editorTweakExisting.test.ts`.
- Known unrelated failure: `editorImageActions.test.ts` "does not give the current image" asserts the prompt lacks `00_background.png`, but the temp name `<uuid>_background.png` contains it (subtask 01 test bug).
