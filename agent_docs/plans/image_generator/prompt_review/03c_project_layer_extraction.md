---
status: Done
subtask_of: plans/image_generator/prompt_review/03_editor_image_operations.md
---

# Review project layer extraction and corrections

## Goal
Users inspect and correct a layer extraction request and each corrective retry before generation, then return to the selected source in the splitter.

## Context
Parent: `03_editor_image_operations.md`. See [operation inventory](editor_operations_inventory.md). `editor/layerJobs.ts`, `editor/layerExtract.ts`, `editor/actions.ts`, shared review helpers; read `agent_docs/deep_dives/background_layer_splitter.md`. Follow 03b. Layer jobs currently live in memory and extraction automatically retries changed prompts. Preserve unrelated working changes.

## Requirements
1. Gate nonblank layer extraction requests and every changed corrective attempt. Review the source, selected region, actual guides if supplied, transparency, unchanged-pixel requirements and output size/path. Keep blank-text literal-region extraction mechanical with no preparation or review.
2. Preparation uses the existing Codex launcher and configured image AI, explicitly prohibits generation, writes a fully specified request and stops. Only explicit submission starts a generation run; no capability isolation or replacement provider.
3. User corrections to prompt and ordered inputs reach generation unchanged. Resolve comic rules and all visual instructions before review; append none after submission.
4. Bind submission to request revision, input contents and operation context. Reject duplicate/stale execution, missing temporary inputs and changed sources. Refresh/restart never auto-submit; lost inputs require re-preparation and renewed review.
5. Extend the shared lifecycle to project-level navigation and input preview validation without inventing a comic. Preserve name conflict checks, layer checks and publication semantics. On failed checks expose a newly prepared correction for review rather than running the existing automatic retry loop. Expire or persist pending state safely on restart; never resume generation automatically.

## Implementation Plan
Adapt this operation group to the existing prepare/review/submit lifecycle with explicit generation continuations and safe temporary-input ownership. Keep image acceptance separate from prompt submission. Update the inventory with implemented routes and actual behavior coverage, and document visible workflow changes in the local editor guide. Keep each change within one engineer day; split further if inspection reveals otherwise.

## Testing Plan
Invoke every listed route through the real action handler using fixture PNGs and a recording Codex launcher. Return a structured prepared request and observe a rendered editable review, working previews and zero generation runs. Edit prompt and ordered inputs, save and submit, then compare the recorded execution request exactly with submitted values. Check preview bytes/dimensions against actual prepared inputs. Cancel and compare published files/metadata unchanged. Exercise changed retry/follow-up, duplicate submit, stale revision, replaced/missing inputs, GET refresh and a reconstructed job manager after restart. Observe no automatic generation. Verify this group's mechanical/unsupported branches stay ungated or rejected as appropriate. Multi-image workflows must observe a separate review/submission for each distinct call. These tests establish application sequencing and launcher payloads, not interception of internal image-tool calls.

## Verification Plan
Run focused integration tests plus affected existing suites: `npx vitest run tools/comic/tests/layerExtract.test.ts`; add lifecycle test files as needed and include them in the recorded command. Run `npm run comic:editor:check`. Record outcomes and coverage in the inventory. No live model calls, server startup or source-text-only assertions as evidence of the gate.
