---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Generate and approve character scenes without mask review

## Goal

Generate or regenerate the background-plus-characters image and approve it using the same editor controls.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Inspect stages/character.ts, character_references.ts, characterValidity.ts and compositeReview.ts. The current CLI requires mask review and invalidates downstream work, unlike the agreed UI MVP.

Dependencies: 03_panel_forms_and_approval.md; 04_background_generation.md

## Requirements

1. Reuse character references, full-scene prompts, dimensions, and artifact names from `stages/character.ts`. Provide an explicit MVP route from the generated full scene to the established background-plus-character artifact, without mask proposal or mask review. Keep no-character panels supported. Retain existing CLI mask behavior as its own workflow. Resolve the existing `characterValidity.ts` prerequisites through an explicit supported UI workflow mode so UI speech/stitch can consume approved MVP scenes without fabricating mask approval or weakening CLI mask validation. Earlier-stage edits preserve downstream work; do not inherit the CLI's destructive revisit/invalidation behavior. Use the shared job and approval UI.

## Implementation Plan

Add an explicit UI MVP generation mode that publishes the generated full scene as the established character composite after validation. Do not fabricate mask approval or weaken existing CLI mask checks. Adapt UI downstream consumers to the explicit mode.

## Testing Plan

Generate a character scene with a fake runner and real image fixtures, inspect/approve it in the editor, and observe the established composite artifact ready for speech. No mask prompt or interactive Codex process is invoked. A no-character panel uses the background. Failure does not record approval. Verify existing CLI mask-validation tests still pass and later artifacts survive an earlier-stage edit.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation result

Implemented the medium enhancement workflow using the existing editor jobs and
approval routes. `editor/characterScene.ts` validates temporary full-scene PNGs
before publication; `uiCharacter.ts` records distinct digest-bound provenance.
`characterValidity.ts` validates UI scenes for speech/stitch consumers (the former
masked CLI validation was removed with the cancelled pixel-preservation task) and
never invalidates anything. Saved panel data, reference mappings,
full-scene prompts, panel dimensions and composite names reuse the stage helpers.
No-character scenes copy the background. Earlier edits and downstream approvals
and files remain intact. No mask approval exists or is fabricated.

## Verification results

- Red: `npx vitest run tools/comic/tests/editorCharacter.test.ts` (invoked via the installed Node executable because npx is unavailable in the sandbox PATH): 2 failures, missing character POST route returned 405 instead of 303.
- Green: `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorCharacter.test.ts tools/comic/tests/editor.test.ts tools/comic/tests/editorBackground.test.ts tools/comic/tests/editorJobs.test.ts tools/comic/tests/editorPanels.test.ts tools/comic/tests/character.test.ts tools/comic/tests/reviewedCharacter.test.ts tools/comic/tests/compositeReview.test.ts tools/comic/tests/speech.test.ts tools/comic/tests/stitch.test.ts`: 10 files, 97 tests passed.
- `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json`: passed.
- `bash scripts/work_dot_bat/update-project-structure.sh`: passed, no index changes.
- No separate heavy suite is configured. Route/job integration tests use fake Codex and real PNG fixtures, including failure/retry, duplicate submissions, explicit acceptance, no-character behavior, provenance tampering, strict CLI rejection and downstream preservation.
- Browser walkthrough not performed: the server is user-managed and no server was started. Review steps are in `agent_docs/deep_dives/local_comic_editor.md`.
