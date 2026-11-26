---
status: Done
subtask_of: plans/image_generator/prompt_review/03_editor_image_operations.md
---

# Review scene and sketch requests separately

## Goal
Users review complete scene renders and each preview-sketch request, including every panel of a full-comic preview.

## Context
Parent: `03_editor_image_operations.md`. See [operation inventory](editor_operations_inventory.md). `editor/jobs.ts` generation branches, `editor/characterScene.ts`, `stages/sketch.ts`, `stages/stitch.ts`, `editor/imageActions.ts`. Follow 03a and reuse its lifecycle extensions. Preserve unrelated working changes.

## Requirements
1. Cover cast-bearing `/character`, `/sketch` stage/all scopes at stages 5/6, and `/preview-sketch`. Resolve references to absolute image inputs and prepare the complete prompt before review. Every distinct panel request needs explicit submission; submitting panel one cannot launch an unseen panel two request.
2. Preparation uses the existing Codex launcher and configured image AI, explicitly prohibits generation, writes a fully specified request and stops. Only explicit submission starts a generation run; no capability isolation or replacement provider.
3. User corrections to prompt and ordered inputs reach generation unchanged. Resolve comic rules and all visual instructions before review; append none after submission.
4. Bind submission to request revision, input contents and operation context. Reject duplicate/stale execution, missing temporary inputs and changed sources. Refresh/restart never auto-submit; lost inputs require re-preparation and renewed review.
5. Keep multi-panel temporary results until appropriate publication; cancel/failure must preserve existing published preview files. Preserve comic/panel return navigation. Keep no-cast copies, reference crop selection, speech drawing/suggestions and ordinary stitching mechanical/text-only; unsupported stage-4 and browser sketch assembly routes stay unsupported.

## Implementation Plan
Adapt this operation group to the existing prepare/review/submit lifecycle with explicit generation continuations and safe temporary-input ownership. Keep image acceptance separate from prompt submission. Update the inventory with implemented routes and actual behavior coverage, and document visible workflow changes in the local editor guide. Keep each change within one engineer day; split further if inspection reveals otherwise.

## Testing Plan
Invoke every listed route through the real action handler using fixture PNGs and a recording Codex launcher. Return a structured prepared request and observe a rendered editable review, working previews and zero generation runs. Edit prompt and ordered inputs, save and submit, then compare the recorded execution request exactly with submitted values. Check preview bytes/dimensions against actual prepared inputs. Cancel and compare published files/metadata unchanged. Exercise changed retry/follow-up, duplicate submit, stale revision, replaced/missing inputs, GET refresh and a reconstructed job manager after restart. Observe no automatic generation. Verify this group's mechanical/unsupported branches stay ungated or rejected as appropriate. Multi-image workflows must observe a separate review/submission for each distinct call. These tests establish application sequencing and launcher payloads, not interception of internal image-tool calls.

## Verification Plan
Run focused integration tests plus affected existing suites: `npx vitest run tools/comic/tests/editorCharacter.test.ts tools/comic/tests/editorPreviewSketch.test.ts tools/comic/tests/editorFullSketch.test.ts tools/comic/tests/editorChooseReference.test.ts tools/comic/tests/editorStitch.test.ts tools/comic/tests/sketch.test.ts tools/comic/tests/stitch.test.ts`; add lifecycle test files as needed and include them in the recorded command. Run `npm run comic:editor:check`. Record outcomes and coverage in the inventory. No live model calls, server startup or source-text-only assertions as evidence of the gate.
