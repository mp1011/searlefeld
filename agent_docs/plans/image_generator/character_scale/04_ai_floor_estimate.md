---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# AI Floor Estimate

## Goal
When a location image has no saved floor scale, the user can click "Estimate floor with AI" on the Background Measurement page. The agent proposes a floor quad and its real-world dimensions, which appear on the page as an unsaved draft for the user to adjust and save. From then on the human owns the values.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`. Depends on `02_background_floor_editor.md`.
- The agent runs non-interactively through `tools/comic/codex.ts`, as a background job with the existing active-agent modal (see `editor/jobs.ts` and `editor/layerJobs.ts` for the pattern).
- Useful hints for the prompt: the cast heights (subtask 01 config) and the Chinese Room monitor size and mount height in `cast-height-reference.md` give known real-world sizes in apartment views. The prompt should ask for a rectangle on the floor whose corners are visible, and for its size in cm. Where possible, it should also ask for a vertical reference: the base and top of an upright object of known height, such as a door or the monitor.

## Requirements
1. The button appears only when no `<name>.scale.json` exists.
2. The agent's answer is parsed as JSON and checked with the same `validateScale` as manual saves. An invalid answer is retried up to 2 times, then the error is shown.
3. A valid estimate fills the corner handles, the cm inputs and, if the agent gave one, the vertical reference. The draft is marked "AI estimate — not saved". Nothing is written until the user clicks Save. A save from an AI draft records `origin: "ai"`, and any later manual save records `"human"`.
4. Once a scale file exists, the AI estimate is no longer offered.

## Implementation Plan
- The job writes the draft to a temp file (e.g. under the editor's job state). The page loads it as the initial unsaved state when present.

## Testing Plan
- Parser: a well-formed agent JSON reply yields a quad and dimensions. A reply with three corners or prose-wrapped junk is rejected with a message.
- Job with a stubbed agent returning valid JSON: afterwards, GET of the page shows those corner values with the "not saved" marker, and no sidecar file exists.
- Job with a stubbed agent returning invalid JSON three times: the page shows the error, and no draft or sidecar exists.
- GET of a page whose sidecar exists contains no "Estimate floor with AI" button.

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- The user runs the estimate on a location without a scale, sees a plausible draft grid, adjusts a corner and saves.
