---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/plan.md
---

# Accept an existing background

## Goal

Let the user keep each generated background and continue to the next phase.

## Context

Background Adjust follows Background Generation. Existing strips may already have advanced beyond this point.

## Research

The browser routes use comic-wide stage IDs from `tools/comic/navigation.ts` and persist them in each strip's `status.json`. Full Background stitches the original panel PNGs in `tools/comic/detailStrip.ts`.

## Requirements

Show the generated background for each panel. Allow acceptance without entering a prompt or generating an image. Preserve acceptance across reloads and allow progression once every panel has an accepted background.

## Implementation Plan

Insert Background Adjust in the navigation order while retaining the existing stage IDs. Record a digest for each accepted original and let Full Background stitch the same PNGs. Preserve progress when opening older strips.

## Testing Plan

Open a two-panel strip, accept one original, reload, and accept the second. Verify the next phase receives those originals. Open a previously completed strip and verify its progress is preserved.

Route tests exercise the rendered forms with two distinct PNGs, reopen the strip with a fresh editor instance, and inspect the stitched output pixels. They also check that a changed image requires a fresh acceptance and that a completed strip keeps its saved Speech stage and approvals.

## Verification Plan

From the repository root, run `npm test` and `npm run comic:editor:check`. The behavior tests above and the editor type check must pass.
