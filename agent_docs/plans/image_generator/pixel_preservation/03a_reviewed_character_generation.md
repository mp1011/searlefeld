---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/03_stage_integration.md
---

# Generate and separately review bounded character panels

## Goal
Stage 5 retains a full scene source and advances only after explicit mask approval and separate acceptance of a verified bounded composite.

## Context
First child of `03_stage_integration.md`; depends on `01_mask_review.md` and `02_bounded_composite.md`. Integrate `stages/character.ts`, `maskReview.ts`, `compositeReview.ts`, and review hooks. Preserve `NN_background_and_character.png`, style enforcement, character references, and foreground occlusion.

## Requirements
0. Explicitly approve the character source before creating character or foreground masks. Source review offers approve/tweak/regenerate/quit; bind persisted approval to exact inputs and settings and repeat it after every source change.
1. Retain the full scene separately from the background and published composite.
2. Support proposal, natural-language critique, explicit mask approval, and separate seam/shadow review.
3. Seam feedback revises the mask without regenerating the source; source tweaks or regeneration require renewed approval.
4. Preserve foreground occlusion through the bounded compositor's supported representation and reject incompatible dimensions.
5. No-character panels mechanically preserve the background and receive normal review without model generation.
6. Quit and failed Codex sessions cannot advance status or publish unaccepted output, even if a failed session writes a file.

## Implementation Plan
Connect existing review APIs to the actual stage handler. Define stage-owned artifact names for subsequent children. Publish the established downstream filename only after composite validation and acceptance. Keep mask approval distinct from generic panel acceptance. Update generation/review usage and architecture docs.

## Testing Plan
Use real PNG fixtures and fake Codex/terminal sessions through the actual handler: propose, critique, approve, separately accept; reject seams and revise the mask; regenerate source and approve again. Observe source reuse during mask revision and no advancement on failure/quit. Cover foreground and no-character panels and decode outputs to verify exact outside-mask preservation.

## Verification Plan
Run focused character/mask/composite tests and relevant type checks. Inspect a representative overlay and composite; record commands/results and distinguish simulated sessions from unverified real-agent behavior.

## Research and workflow progress

- Plan and clarity: existing plan retained; medium enhancement using small-enhancement-tdd.
- Exploration complete: Stage 5 currently keys magenta; maskReview/reviewComposite already implement explicit approval and separate acceptance. Stage-owned source and review paths will connect these APIs. Foreground segmentation will use pixel-spans JSON directly.
- Observable for handler tests: real PNG inputs plus fake Codex sessions and terminal replies produce decoded output pixels, review artifacts, session counts, and status. Failed/quit sessions must leave the published filename absent.
- Remaining phases: failing handler tests, implementation, end-to-end fixture verification, regression, documentation and status update. TaskCreate/TaskUpdate are unavailable in this runtime; progress is recorded here instead.

## Implementation and verification results

- Source review correction: added explicit character-image approval before character/foreground mask creation, persisted digest/settings binding, pending-source resume, and source review after composite-triggered tweak/regeneration. Legacy mask acceptance cannot bypass the new source gate. Foreground binding remains validated at composite consumption independently of source reuse.
- Correction verification: `node_modules/vitest/vitest.mjs run tools/comic/tests` passes all 189 tests. `node_modules/typescript/bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck tools/comic/cli.ts tools/comic/tests/reviewedCharacter.test.ts tools/comic/tests/characterFixture.ts` passes. Tests exercise the actual handler with simulated user/model sessions; live image review remains a human check. Initial NodeNext checking was incompatible with the CLI's module setup; bundler resolution passes.
- Scaffolding/failing tests complete: the handler fixture exposed publication after a failed source session that wrote a PNG. The initial broad red run was interrupted because legacy menus did not understand mask actions; a focused failure test reproduced the defect precisely.
- Implementation complete: retained full-scene source; explicit mask and separate composite gates; mask-only seam revisions; source tweak/regeneration with renewed approvals; JSON foreground occlusion; exact no-character copies; publish only after accepted-composite revalidation.
- Automated regression: installed Node v22.16.0 ran `node_modules/vitest/vitest.mjs run tools/comic/tests`: 18 files, 156 tests passed. Runtime required sandbox escalation because the installed Node path is inaccessible within the sandbox; no dependencies were installed.
- Type check: `node_modules/typescript/bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck tools/comic/stages/character.ts tools/comic/compositeReview.ts tools/comic/tests/character.test.ts tools/comic/tests/reviewedCharacter.test.ts` reports only the pre-existing Buffer-to-string error at `tools/comic/stages/stitch.ts:115`. HEAD contains the same call and string-only fsutil signature. No new type errors were reported.
- Manual verification complete: visually inspected enlarged representative overlay and bounded composite in `tmp/character-review-qa/`; the rendered boundary and extracted region align. Handler sessions were simulated, not live-agent image generation. Neither verify/run skill nor a heavy test suite is configured, so actual-handler PNG tests supply integration coverage.
- Documentation complete: architecture/usage updated in overall.md and deep_dives/mask_review.md. Ran update-project-structure.sh; it reported +0/-0 (new test remains untracked, consistent with existing uncommitted prerequisite files).
- No new unimplemented recommendations; remaining resume/invalidation and revisit/downstream work is already tracked in 03b and 03c.
