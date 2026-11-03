---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/03_stage_integration.md
---

# Resume reviewed panels and reject stale approvals

## Goal
Users resume valid pending reviews without losing work, while changed inputs or missing metadata force renewed review and invalidate dependent output.

## Context
Second child of `03_stage_integration.md`; depends on `03a_reviewed_character_generation.md`. `stages/review.ts` skips accepted panels before validation. `compositeReview.ts` validates review bindings but stage integration must bind current generation settings and the published output. Also inspect status, revisit, and CLI dispatch.

## Requirements
1. Validate approval, report, exact input/output digests, foreground, and scene/style settings before skipping accepted panels.
2. Preserve valid pending mask and composite reviews through quit/resume without unnecessary source generation.
3. Legacy composites and missing metadata never imply mask approval.
4. Stale character output invalidates speech/color/strip files and dependent acceptance/completion, including on direct resume into later stages.
5. Preserve unrelated panels and upstream work; validation failures cannot advance status.

## Implementation Plan
Add asynchronous validation before accepted-panel skipping and explicit decisions to regenerate source, resume mask review, or resume composite review. Bind source validity to generation settings. Validate stage 5 prerequisites before downstream consumption. Centralize dependent artifact/status invalidation for use by revisit. Document legacy migration and resume behavior.

## Testing Plan
Through actual handlers, quit during both review gates and resume while observing retained source and correct prompts. Independently mutate background, source, mask, foreground, report, cutout, published output, and scene/style settings; delete metadata/report/output. Assert stale accepted panels reopen, dependent outputs/status invalidate, and unrelated panels survive. Resume directly at speech/stitch after mutation and verify stale data cannot be consumed. Exercise failure/retry without premature advancement.

## Verification Plan
Run focused character/review/status and downstream resume tests with real images and applicable type checks. Record commands/results and verify exact outside-mask preservation on newly accepted output.

## Research and implementation results

- Stage 5 previously skipped accepted indexes without checking files and regenerated every pending source. It now validates current bindings before skipping, resumes valid mask/composite candidates, and checks settings again before recording acceptance.
- `tools/comic/characterValidity.ts` centralizes source/settings bindings, accepted publication validation, downstream artifact/status invalidation and prerequisite checks. Speech/stitch handlers and dispatch validate before downstream use, including completed-comic resume. Revisit shares dependent artifact cleanup; full nested review cleanup remains assigned to 03c.
- Downstream test fixtures now establish real mask approval/composite acceptance rather than relying on legacy filenames. `fsutil.writeFileAtomic` accepts Buffer as well as string, fixing the existing stitch type error without changing runtime behavior.
- Resume and legacy migration behavior is documented in `agent_docs/deep_dives/mask_review.md`.

## Verification results

- Observable: handler return stage, persisted acceptance/completion, Codex call count, exact candidate paths, retained source bytes, dependent artifact deletion and unrelated-panel retention, using real PNG fixtures and fake terminal/Codex sessions.
- Added handler coverage for both quit/resume gates; background/source/mask/overlay/foreground/report/cutout/published image mutations; scene/style changes; missing binding/review/report/output; legacy acceptance; direct speech/stitch and completed-dispatch resume; renewed publication acceptance. Existing tests check failure/retry gates and exact decoded outside-mask preservation.
- A regression test reproduced silent republishing after changed published output (stage 6 returned when stage 5 was required), then passed after acceptance invalidation was implemented.
- `node node_modules/vitest/vitest.mjs run tools/comic/tests`: 176 tests passed across 18 files (final run outside the sandbox because the sandbox blocks Windows user-info access in the CLI child process).
- `node node_modules/typescript/bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck tools/comic/cli.ts tools/comic/tests/reviewedCharacter.test.ts tools/comic/tests/characterFixture.ts`: passed.
- `scripts/work_dot_bat/update-project-structure.sh`: passed (+0/-0; generator indexes tracked paths).
- No heavy suite or verify/run skill is configured. Actual handlers and real images provide the end-to-end mechanical verification; live model segmentation quality was not evaluated.
