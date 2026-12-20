---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/plan.md
---

# Adjust remaining panels

## Goal

Generate individually reviewable previews for all pending panels with one action.

## Context

Build on subtask 2. A user can accept a representative panel first to establish a visual reference.

## Requirements

Adjust remaining panels skips accepted panels. For each pending panel use its latest image, the global prompt, its panel prompt and the other panels’ reference backgrounds. Every generated preview awaits individual acceptance.

## Implementation Plan

Reuse the single-panel edit operation for each pending panel. Keep each result associated with its own panel and preserve successful previews if another edit fails.

## Research

The editor already identifies pending panels by accepted image digest. Each preview is saved by panel index, and the single-panel request uses the latest preview as its primary input and accepted adjustments or originals for sibling references. The batch reuses those rules, runs edits in panel order, and reports any failures with links to the individual review pages.

## Testing Plan

Start with one accepted panel and two pending panels with distinct prompts. Invoke the button once. Check the two edit requests and their references, review the two previews, and accept one. Verify the other remains pending. Simulate one failed edit and check the successful preview is still reviewable.

The editor route tests submit the rendered form, inspect fake Codex requests and their PNG inputs, and open and accept the resulting previews through the editor routes.

## Verification Plan

From the repository root, run `npm test` and `npm run comic:editor:check`. The behavior tests above and the editor type check must pass.
