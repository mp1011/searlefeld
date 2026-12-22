---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/second_round/plan.md
---

# Publish the approved set

## Goal

Publish every selected view to the background library in one action and start fresh after success.

## Context

Source images may live in different folders. The same set name supplies the subfolder and the filename suffix.

## Requirements

Enable Publish All only for a nonempty, fully approved selection. Copy source poses and measurements. Overwrite matching outputs. Clear the draft only after successful publication of the entire set.

## Implementation Plan

Validate approvals at publish time. Resolve each destination relative to its source, prepare the images and metadata, and handle failures so publication can be retried consistently. Refresh library discovery and clear the successful draft.

## Testing Plan

Select sources from two directories and confirm publication is unavailable until both previews are approved. Publish a holiday set over one existing output. Reopen the library and verify both updated images, their source-specific metadata and paths such as apartment/holiday/sofa_holiday.png. Verify the draft opens empty. Simulate a write failure and confirm the approvals survive reopening and a retry publishes the complete set.

## Verification Plan

Run `npm test` and `npm run comic:editor:check` from the repository root. Both must pass, including the behavior checks above where automated.

## Research and verification

Implemented in `tools/comic/editor/backgroundSet.ts`, extending the existing draft
and per-view approvals. Scale sidecars use `<stem>.scale.json`; poses use
`<image>.poses.json`, and generated cutouts are keyed by source identifier, so
publication also copies cutouts to their destination-specific keys.

Route tests observe published bytes, metadata, discovery, retained approvals and
successful retry. The added test failed before implementation and passes now.
The full Vitest run passed 677/679 tests in the sandbox; the two Windows
user-info subprocess failures passed outside the sandbox (10/10 tests in those
files). Editor TypeScript checking passed. npm is unavailable on PATH, so checks
used the equivalent Vitest and TypeScript entry points directly with local Node.
No server was started; no separate heavy suite or verify skill is available.
Publication is retry-consistent, not a multi-file atomic transaction: interruption
can leave partial outputs while retaining the draft for a complete retry.
