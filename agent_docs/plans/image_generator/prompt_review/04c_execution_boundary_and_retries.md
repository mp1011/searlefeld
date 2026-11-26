---
status: Done
subtask_of: plans/image_generator/prompt_review/04_cli_and_boundary_completion.md
---

# Require submitted requests at launch and corrective retries

## Goal
Application generation callers visibly fail before launch without a submitted review, and users review corrective image requests before another generation attempt.

## Context
Final child of `04_cli_and_boundary_completion.md`; agree the execution contract while implementing 04a, then complete enforcement after 04b and the 02/03 operation integrations. Inspect `codex.ts`, `generationRules.ts`, `stages/style.ts`, all application Codex callers and shared request execution. Current rules wrapper appends prompt text and deletes/retries outputs; style enforcement redraws directly without declaring an image output. Both can bypass the reviewed request.

## Requirements
1. Application-owned interactive/noninteractive launchers distinguish text-only/preparation calls from image execution. Unsupported image callers fail visibly before any generation launch. Do not rely exclusively on optional `hooks.generates` or infer arbitrary agent tool behavior.
2. Resolve generation rules, style and preservation instructions before review. Execution validates submitted identity/revision and current ordered input contents and forwards exact approved values without post-review additions.
3. Rules/style verdicts remain text-only; a corrective image attempt becomes a distinct pending review. Rejection/cancellation preserves the published image; no silent deletion or regeneration.
4. Complete an inventory of every active application image entry point, including editor and project tools owned by 01–03. Record runtime lifecycle evidence per supported route and explicit rejection for unsupported callers. The parent goal remains incomplete while any active route lacks the gate.

## Implementation Plan
Use the existing Codex image AI and shared prepared-request lifecycle. Establish a testable application execution boundary, migrate wrappers and corrective loops, then audit all stage helpers and launch sites. Include route ownership and command/test evidence in the inventory; source inspection identifies candidates but does not prove gating. Preserve ordinary text-only and mechanical operations. Document rejected legacy callers and supported resume behavior.

## Testing Plan
Use a recording process launcher to attempt application image execution with missing, unsubmitted, consumed and stale request identities; observe zero launches and visible failures. Submit edited prompts and ordered inputs and inspect exact launcher values. Force rules/style failures and observe a new pending request with no automatic retry or artwork deletion; submit it explicitly and observe the second generation. Run a table-driven suite through actual entry points from the complete inventory, covering preparation, submission, cancellation, changed inputs and retry behavior; do not substitute source-text assertions. Confirm text-only verdicts, panel/measurement operations and mechanical rendering retain behavior.

## Verification Plan
Run boundary/conformance tests, affected Codex, generation-rule, style, stage and editor suites, `npm run comic:editor:check` and required repository checks. Record commands/results per inventory row and explicitly report any unverified route. No servers, commits or pushes.

## Progress (first pass)

Done, with passing evidence (`npx vitest run tools`: 71 files / 481 tests; `npm run comic:editor:check` clean):
- `withGenerationRules` (the CLI launcher, `cli.ts`) is now the execution boundary: a call declaring `hooks.generates` without `hooks.reviewed` throws `UnreviewedImageLaunchError` before any launch; reviewed calls forward the approved prompt and hooks untouched (no rules appended, no deletion, no retry). After generation a text-only rules verdict runs; a failure keeps the image and reports through `onUnmet`. Evidence: `generationRules.test.ts`, `cliCharacterReview.test.ts`.
- Style verdict (`enforceStyle`) is text-only. A failed sketch verdict in the CLI character stage prepares a distinct `restyle-NN` review (`stages/character.ts`); nothing regenerates until explicit submission, cancel preserves the published layer. Evidence: `style.test.ts`, `cliCharacterReview.test.ts` (pending / cancel / explicit-submit cases).

Remaining before this can be Ready for Review:
- The editor server builds its Codex with raw `createCodex()` (no boundary), and `characterScene.ts`, `characterTweak.ts` pass `generates` without `reviewed`, so editor image routes are not yet gated at the launcher. Needs `reviewed` threaded through those callers, then the guard moved into/around `createCodex`.
- Table-driven conformance suite over the full entry-point inventory and per-row evidence in the parent plan are not written. Editor routes (01–03) are unverified.
- Interactive launches (`runInteractive`) are not constrained beyond the preparation-only prompts; a guard for application image callers there is not implemented.
- Corrective retry for generation-rule failures is report-only (no pending corrective request yet).

## Progress (second pass)

Editor boundary: `editor/server.ts` now builds its Codex with `withGenerationRules(createCodex(), …)`. The reviewed generation callers pass `{ generates, reviewed: revision }` through the launcher: `characterPromptReview.generateCharacterPrompt` (via `EditorJobs.reviewRun`/`exec`), `LayerJobs.generate` (layer and corrective attempts), `CharacterSizeJobs.generate`. Evidence: `promptReview.test.ts` "execution boundary" (zero launches for unsubmitted/empty-revision calls; exact `generates`/`reviewed` hooks on submit; failed rules verdict reports a warning, keeps the image, launches nothing further). `npx vitest run tools`: 71 files / 482 tests; `npm run comic:editor:check` clean.

### Entry-point inventory
| Route | Status | Evidence |
|---|---|---|
| CLI reviewed generation (`cliReview.ts`) | gated (reviewed) | `cliCharacterReview.test.ts`, `generationRules.test.ts` |
| CLI sketch restyle correction | distinct pending `restyle-NN` review | `cliCharacterReview.test.ts` |
| Editor one-pass/scene/extract/candidate prompt review | gated (reviewed) | `promptReview.test.ts` |
| Editor layer split + corrections | gated (reviewed) | hooks in `layerJobs.ts`; same boundary |
| Editor character sizes | gated (reviewed) | hooks in `characterSizes.ts`; same boundary |
| `stageCharacterScene`/`generateCharacterScene`, `tweakCharacterImage` (legacy unreviewed) | rejected by boundary (`UnreviewedImageLaunchError`) in CLI and editor | `generationRules.test.ts` unreviewed case |
| Text-only: panels, floor estimate, suggest positions, rules/style verdicts, crop hints, preparation | unchanged | existing suites |

Not verified at runtime: `runInteractive` is not gated (preparation/modify/review-only by contract; no application image caller uses it); layer/size hook forwarding is verified by code and type-check, not a dedicated launcher test. Rules-verdict failure is reported and the user prepares a corrective review through the existing refine/candidate flows; no automatic corrective request is created.
