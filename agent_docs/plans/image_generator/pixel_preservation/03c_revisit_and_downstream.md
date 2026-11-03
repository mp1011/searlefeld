---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/03_stage_integration.md
---

# Revisit reviewed panels and produce the final strip

## Goal
Users revisit reviewed character panels and regenerate speech and strips without stale review artifacts or outputs surviving.

## Context
Third child of `03_stage_integration.md`; depends on `03a_reviewed_character_generation.md` and `03b_resume_and_invalidation.md`. `revisit.ts` currently lists only legacy character files and per-panel outputs. Use the preceding children's artifact and invalidation helpers; inspect speech/stitch consumers and usage/architecture docs.

## Requirements
1. Cleanup includes sources, mask revisions, overlays, approval metadata, cutouts, reports, and composite reviews.
2. Background/character revisits clear affected stage 5 and dependent speech/color/strip artifacts and acceptance; stage 5 revisits retain approved backgrounds.
3. Panel revisits preserve other panels while invalidating shared strip output and downstream stage completion.
4. Speech/stitch consume the accepted established composite filename with foreground and no-character behavior preserved.
5. Complete integrated usage/architecture documentation and parent verification evidence.

## Implementation Plan
Extend centralized artifact enumeration and invalidation to nested review directories and shared strip outputs. Exercise regeneration through final strip production. Update docs and generated project structure when new files require it. Retain the parent's pixel-preservation contract.

## Testing Plan
Accept a bounded composite through actual handlers, add speech, and stitch. Revisit a single panel and whole background/character stages; observe correct retained/deleted files and acceptance/completion. Rebuild and verify speech/stitch uses newly accepted pixels. Include foreground, no-character panels, legacy files, and parent mutation/quit/resume scenarios using decoded pixels rather than prompt assertions.

## Verification Plan
Run focused character/revisit/speech/stitch tests, `npm test`, and applicable repository mechanical/type checks. Perform the parent's representative walkthrough with natural-language critique, separate composite acceptance, overlay/seam inspection, zero outside-mask changes, and quit/resume. Record commands/results and unverified real-agent behavior. Mark the integration parent Ready for Review only after all children and parent requirements are verified.

## Research and completed workflow

- Medium enhancement route; existing plan retained. Exploration found downstream validation already provided by 03b. Revisit omitted Stage 5's exported source, foreground spans and nested review directory. TaskCreate/TaskUpdate are unavailable; phases were reported in conversation and here.
- Observable: retained/deleted files, panel acceptance/completion, actual handler progression and decoded accepted/speech/strip pixels. Two new cleanup tests failed because retained source/review artifacts survived, then passed after adding Stage 5 exported paths to centralized enumeration and recursive cleanup.
- Added single-panel isolation and whole-stage cleanup/status tests, preserving approved backgrounds for Stage 5 and earlier character reviews for Stage 6. Legacy cleanup remains covered. Actual-handler integration accepts foreground composites and exact no-character copies, adds speech, stitches, revisits, replaces the source and rebuilds; complete decoded strip-panel comparisons prove new accepted pixels reach the strip.
- Focused character/revisit/speech/stitch run passed 63 tests before three final whole-stage cases. Final `npm test`: 183 tests across 18 files passed. No heavy suite is configured; real-image handler tests supply integration coverage.
- `node node_modules/typescript/bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck tools/comic/cli.ts tools/comic/tests/revisit.test.ts tools/comic/tests/reviewedCharacter.test.ts`: passed.
- `work --run run-checks --no-tighten --skip-tests`: all seven gates passed. Initial invocation lacked active Node; prepending the installed runtime resolved structural/source-assertion/audit checks. Tests/checks used sandbox escalation for installed runtime and CLI user-info access; no dependencies installed.
- Updated usage/architecture and integration parent evidence. `work --run update-project-structure` passed (+0/-0; no new files in this child). No new unimplemented recommendations.
- Parent walkthrough: handler tests exercise natural-language critique, separate acceptance, zero outside-mask decoded changes, quit/resume and mutation scenarios. Existing enlarged overlay/composite fixtures were visually inspected again; extraction aligns with the boundary. Sessions are simulated: live segmentation, artistic seams and generated-character quality remain unverified. No verify/run skill is available.
