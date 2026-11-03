---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/plan.md
plan_order:
  - plans/image_generator/pixel_preservation/03a_reviewed_character_generation.md
  - plans/image_generator/pixel_preservation/03b_resume_and_invalidation.md
  - plans/image_generator/pixel_preservation/03c_revisit_and_downstream.md
---

# Integrate reviewed masks into character generation

## Goal
Stage 5 generates a character-containing scene, proposes a mask for critique, and advances only after both mask approval and acceptance of a verified bounded composite. Resume and revisit preserve valid work and reject stale approvals.

## Context
Depends on `01_mask_review.md` and `02_bounded_composite.md`. Main integration points are `character.ts`, `review.ts`, `revisit.ts`, and the existing character/revisit/speech/stitch tests. Preserve existing downstream composite filenames and foreground occlusion behavior.

## Requirements
1. Generate a retained full scene source rather than treating the model output as the final panel. Preserve style and character-reference requirements.
2. Run the mask proposal/critique/approval workflow before creating the composite; separately review the composite for seams and shadows.
3. Source tweaks or regeneration require renewed mask approval. Seam feedback can revise the mask without needlessly regenerating the source.
4. Validate approval, composite report, and their input/output digests before reusing artifacts or skipping accepted panels on resume.
5. Invalidate dependent speech/color/strip artifacts and stage acceptance when their character composite becomes stale. Integrate all new artifacts with revisit cleanup.
6. Preserve valid pending reviews across quit/resume. Handle missing artifacts and failed Codex sessions without advancing stage status.
7. Preserve foreground occlusion, no-character panels, and downstream speech/stitching behavior. Define no-character behavior explicitly: mechanically preserve the background and require normal panel review without unnecessary generation.
8. Keep existing generated panels compatible by requiring the new review workflow when no valid approval metadata exists; never infer mask approval from a legacy composite.

## Implementation Plan
Replace the stage 5 generation path with a retained scene source plus the two preceding workflows. Reuse existing CLI review conventions, extending review hooks only where needed to validate accepted panels before skipping them. Bind style/scene changes to source invalidation. Add stage-owned artifact enumeration and downstream invalidation, including stitched strip outputs. Update prompts, usage documentation, and Image Creator architecture docs to reflect the new flow. Remove the parent's superseded note about coding authorization only if needed; retain its agreed pixel-preservation contract.

## Testing Plan
Run the actual stage handler with real image artifacts and fake Codex/terminal sessions: propose, critique, approve, composite-review, advance; quit during mask review and resume; revise a mask after composite rejection; regenerate source; change each approved input externally; remove metadata/report/output; and revisit a panel. Verify no stale accepted panel is skipped, downstream outputs/acceptance are invalidated, and accepted pixels pass the preservation checker. Cover no-character panels, foreground occlusion, failure/retry, and speech/stitch consumption of the final accepted composite.

## Verification Plan
Run focused integration suites and `npm test`, then applicable repository mechanical/type checks. Perform a representative interactive stage 5 walkthrough with natural-language mask critique and separate composite acceptance. Inspect mask overlay and seams, verify zero outside-mask changes, and test quit/resume. Record actual commands/results and any unverified real-agent behavior; do not substitute prompt-text assertions for workflow behavior.

## Execution Order

The do-work-yolo large-task route splits implementation into these sequential children:

1. [Generate and separately review bounded character panels](03a_reviewed_character_generation.md).
2. [Resume reviewed panels and reject stale approvals](03b_resume_and_invalidation.md).
3. [Revisit reviewed panels and produce the final strip](03c_revisit_and_downstream.md).

The parent requirements and verification contract remain authoritative. All three children are implemented and Ready for Review; integrated verification is recorded below.

## Integrated verification evidence

- 03a implements retained sources, explicit mask approval, separate composite acceptance, renewed source-edit gates, foreground occlusion and exact no-character behavior. 03b covers valid pending resume, legacy migration and stale input/output/settings invalidation. 03c completes nested revisit cleanup and regeneration through speech and final stitching.
- `npm test`: 18 files, 183 tests passed. Real PNG handler fixtures cover natural-language contact-shadow/seam critique, both review gates, quit/resume, source edits/regeneration, failures and background/source/mask/overlay/foreground/report/cutout/publication/settings mutations. Decoded Stage 5 pixels outside the approved region equal the background.
- Foreground and no-character cases run actual character, speech and stitch handlers twice around a Stage 5 revisit. Every decoded strip-panel pixel matches resized speech output; speech retains accepted composite pixels outside its bubble; changed source pixels reach the rebuilt strip. Revisit tests cover panel isolation, whole stages, nested history, legacy files, shared strip/backup deletion and acceptance/completion rewinding.
- CLI and changed tests pass TypeScript checking with `--noEmit --target es2022 --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck`. `work --run run-checks --no-tighten --skip-tests`: all seven gates passed, including audit. `work --run update-project-structure`: passed (+0/-0; tracked paths only).
- Inspected `tmp/character-review-qa/overlay-large.png` and `composite-large.png`: inner boundary/interior align with bounded extraction. CLI and handler walkthroughs use simulated Codex sessions. Live-agent segmentation, artistic seams and generated-character quality remain unverified. No heavy suite or verify/run skill is available.
