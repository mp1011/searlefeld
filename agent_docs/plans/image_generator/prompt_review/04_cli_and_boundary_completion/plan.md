---
status: Done
subtask_of: plans/image_generator/prompt_review/plan.md
plan_order:
  - plans/image_generator/prompt_review/04_cli_and_boundary_completion/04a_cli_character_review.md
  - plans/image_generator/prompt_review/04_cli_and_boundary_completion/04b_cli_stitch_and_interactive.md
  - plans/image_generator/prompt_review/04_cli_and_boundary_completion/04c_execution_boundary_and_retries.md
---

# Require prompt review across CLI and interactive entry points

## Goal
Users receive exact-prompt/input review from CLI and interactive image workflows, with no alternate generation path bypassing explicit submission.

## Context
Depends on `../01_resolved_character_review.md`, `../02_character_revisions_and_extraction/plan.md`, and `../03_editor_image_operations/plan.md`. Inspect `cli.ts`, `codex.ts`, `generationRules.ts`, `stages/character.ts`, `stages/stitch.ts`, stage retries, and the comic-edit skill instructions. Reuse the same preparation/review/generation lifecycle and existing Codex image AI, including when an interactive agent prepares the request.

## Requirements
1. Inventory every CLI/interactive image entry point and integrate it with the same prepared-request and submission lifecycle. Provide access to all image previews through the shared review surface before execution; terminal text alone is insufficient.
2. Route application-owned interactive/noninteractive generation launchers, stage helpers and generation-rule retries through explicit submission. Preparation instructions ask for a fully specified request and no image generation; execution instructions use the approved request without rewriting it. Unsupported application callers fail visibly before launching generation. Do not require interception of arbitrary internal agent tool calls.
3. Changed prompts/inputs require renewed review. Noninteractive operation without a submitted reviewed request cannot generate. Exiting or cancelling leaves artwork unchanged.
4. Preserve mechanical stitch/crop/resize and text-only panel/measurement operations. Update user-facing documentation and relevant comic-edit instructions to describe the concrete review flow.
5. Complete the operation inventory with application lifecycle behavior evidence for every supported entry point. Do not declare the parent complete while any active generation route lacks the gate.

## Implementation Plan
Adapt CLI and interactive preparation to the existing review surface without starting servers automatically. Enforce the same request identity/revision at execution. Audit all model wrappers and repair loops for post-review changes. Add missing per-operation behavior coverage alongside each integration and document supported entry points and how users resume pending reviews.

## Testing Plan
Drive CLI menus/stage dispatch with scripted inputs and a recording Codex launcher. Observe preparation and zero generation runs before submission, exact edited requests afterward, cancellation without mutation, and review on changed retries. Attempt application generation actions without a submitted review and observe rejection without a generation run. Run a table-driven conformance suite over the completed entry-point inventory; verify submitted request identity and ordered input contents handed to the generation launcher. Confirm text-only and mechanical paths retain their existing behavior. Test process restart with a pending CLI review and confirm no automatic call.

## Verification Plan
Run focused CLI lifecycle tests, affected existing stage/editor/generation-rule suites, `npm run comic:editor:check`, and the repository checks required for the touched code. Verify state transitions, submitted artifacts and preparation/generation launch counts. Tests establish application behavior and the data handed to Codex, not interception of internal image-tool calls. Do not start long-running servers, commit, or push.

## Implementation children and initial boundary inventory

This exceeds one engineer day and is split into three user-visible operation groups. Execute [04a: CLI character review](04a_cli_character_review.md), [04b: colour conversion and interactive edits](04b_cli_stitch_and_interactive.md), then [04c: execution boundary and corrective retries](04c_execution_boundary_and_retries.md). Agree 04c's launcher contract during 04a; final enforcement depends on the active editor integrations in 02/03 as well. Every child owns behavior coverage alongside its implementation.

| Entry point | Observed current behavior / owner | Required runtime evidence |
| --- | --- | --- |
| CLI stage-5 character render and tweak | Direct noninteractive render / interactive layer edit; 04a | Exact submitted request, browser previews, cancel/restart preservation. Evidence (passing): `cliCharacterReview.test.ts`, `character.test.ts` |
| CLI foreground mask | Direct image call without `generates`; 04a | Separate mask review before launch, ordered background input. Evidence (passing): `cliCharacterReview.test.ts` |
| CLI sketch colour conversion | `colorizeSketches` launches per panel; 04b | Independent review per conversion, no next-panel automatic call. Evidence (passing): `cliStitchReview.test.ts` |
| CLI final-comic tweak | Interactive image edit; 04b | Preparation only, explicit submission and safe publication. Evidence (passing): `cliStitchReview.test.ts` |
| Modify Finished Comic | Unrestricted application interactive session; 04b | Text/preparation allowed; image execution requires reviewed request. Evidence (passing): `cliStitchReview.test.ts` |
| Generation-rule regeneration | Wrapper appends rules and deletes/retries image; 04c | Rules resolved before review; fresh retry submission; image preservation |
| Style corrective redraw | `enforceStyle` calls redraw without `generates`; 04c | Text verdict remains usable; redraw waits for its own submission |
| Shared Codex launchers and other stage helpers | Optional image-output hook is insufficient; 04c | Unsupported application image calls rejected before launch |
| Editor comic/project generation | Operation families owned by 01–03; final audit 04c | Actual action-to-launcher lifecycle evidence for every active route |
| Panel descriptions/review, measurement and verdicts | Text-only; regression coverage in 04b/04c | Existing text operations work without image submission |
| Background crop/resize, no-cast composite, speech and ordinary stitch | Mechanical; regression coverage in 04a/04b | Existing output and zero image-generation calls. 04a no-cast evidence (passing): `cliCharacterReview.test.ts` |

This inventory records source inspection, not passing behavior evidence. Implementation and tests remain pending in the children. Ready for Review denotes completion of this large-task breakdown only; neither this goal nor the parent prompt-review goal is implemented by these planning changes.
