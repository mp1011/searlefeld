---
status: Done
subtask_of: plans/image_generator/prompt_review/04_cli_and_boundary_completion.md
---

# Review CLI character renders and foreground masks

## Goal
CLI users inspect and submit each character render, foreground mask and character tweak through the shared image review surface before generation, and can resume a pending review safely.

## Context
First implementation child of `04_cli_and_boundary_completion.md`; depends on the shared lifecycle in 01 and applicable character integrations in 02. Inspect `cli.ts`, `dispatch.ts`, `stages/character.ts`, `stages/review.ts`, `editor/promptReview.ts` and existing review routes. Current character generation deletes published layers/composites before launch; foreground-mask generation lacks `hooks.generates`. Neither is safe to retain unchanged.

## Requirements
1. Prepare fully specified prompts and ordered image inputs without generating; expose every preview in the existing browser review surface without starting a server. Print concrete navigation/resume instructions when review is pending or the editor is unavailable.
2. Submit each distinct mask, character layer and interactive tweak independently. Execute the submitted identity/revision and exact edited request; changed files or prompts require renewed review.
3. Cancellation, terminal exit and restart preserve artwork and cannot auto-submit. Persist enough pending state to resume explicitly; publish validated temporary outputs only after successful generation.
4. Keep no-character transparency/compositing mechanical and preserve stage acceptance semantics. Update CLI usage documentation with the concrete flow.

## Implementation Plan
Connect stage dispatch to the common preparation/review/execution lifecycle. Make CLI state and review resumption observable through injected launcher/menu dependencies. Replace direct interactive image tweaks with preparation-only sessions followed by explicit submission. Coordinate the execution contract with 04c; do not introduce a second provider or automatic editor startup.

## Testing Plan
Drive real character-stage menus and dispatch with scripted answers and a recording launcher. For mask, render and tweak, observe zero generation before submission, preview bytes and ordered inputs, then exact submitted edits at launch. Cancel each pending operation and compare artwork bytes and approvals. Restart dispatch with pending review and observe no generation until explicit submission. Modify an input and attempt stale submission; observe rejection. Exercise no-cast rendering with zero image runs.

## Verification Plan
Run focused CLI lifecycle tests plus affected character, review, dispatch and revisit suites and `npm run comic:editor:check`. Record passing behavior evidence in the parent's entry-point inventory. Run repository checks applicable to touched files. No servers, commits or pushes.
