---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Generate and approve speech

## Goal

Generate speech from saved dialogue, inspect the complete panel, regenerate if needed, and approve it.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Reuse stages/speech.ts and layers.ts. Downstream prerequisite checks must recognize the explicit MVP character workflow from task 5.

Dependencies: 05_character_generation.md

## Requirements

1. Reuse `stages/speech.ts` dialogue ordering, prompts, speech-layer filenames, and mechanical compositing. Expose per-panel operations independent of terminal prompts and interactive tweaks. Use the MVP character workflow established in task 5. Dialogue remains editable through panel forms; balloon dragging/resizing and direct speech-layer manipulation are outside the MVP. After approval of the final panel, open the Full Comic view and initiate assembly through task 8.

## Implementation Plan

Extract callable speech generation/compositing and connect shared jobs and approvals. Transition to Full Comic after the last Speech approval.

## Testing Plan

Given approved character images and dialogue, observe a speech composite generated for the selected panel. Check dialogue reaches the runner in the saved order. Exercise silent panels, failed generation, regeneration, approval persistence, and transition from the last Speech panel to Full Comic. Missing prerequisites produce readable errors without advancing approval.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation results

- Shared jobs, POST actions and per-stage rendering already existed for Background
  and Character. Speech now uses those same persisted job/retry/locking controls.
- `generatePanelSpeech` reuses speech ordering/prompt/layer names and `layers.ts`
  compositing without terminal review or interactive tweaks. Temporary output and
  input checks preserve existing published work on failure.
- Explicit `ui-full-scene` prerequisite validation leaves strict CLI mask validation
  unchanged. Approval is separate and advances in the established panel order.
- Final Speech approval persists Full Comic selection. Assembly initiation remains
  the task 8 integration at that destination; task 8 is not implemented here.

## Verification results

Observables: POST route responses, runner prompts, decoded composite pixels,
persisted jobs/status and rendered navigation against disposable fixture comics.
New tests first failed with HTTP 405 because the Speech action did not exist.

Commands (Node runtime invoked by its installed absolute path in this environment):

- `npx vitest run tools/comic/tests/editorSpeech.test.ts tools/comic/tests/editorCharacter.test.ts tools/comic/tests/editorBackground.test.ts tools/comic/tests/editorPanels.test.ts tools/comic/tests/editorJobs.test.ts tools/comic/tests/editor.test.ts tools/comic/tests/speech.test.ts tools/comic/tests/reviewedCharacter.test.ts tools/comic/tests/stitch.test.ts` — 9 files, 81 tests passed.
- `npm run comic:editor:check` (equivalent `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json`) — passed.

No separate heavy suite is configured. No live model calls or server was started.
Browser walkthrough on the user-managed server remains a manual review step;
steps are documented in `agent_docs/deep_dives/local_comic_editor.md`.
