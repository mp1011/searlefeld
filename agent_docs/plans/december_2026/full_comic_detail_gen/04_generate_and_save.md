---
status: Ready for Review
subtask_of: plans/december_2026/full_comic_detail_gen/plan.md
---

# Generate the strip and publish individual panels

## Goal

Submitting the reviewed prompt generates one strip and returns the user to Full Comic with the saved panels ready for individual review.

## Context

Use the existing reviewed-image job flow, saved panel rectangles, and shared strip from subtask 1. A panel may change while generation is running.

## Research

`fullDetailRequest.ts` saves the reviewed basis with the kept panels already placed. The publisher can copy only generated regions into that basis to retain the exact pixels everywhere else. Individual editor approval validates a scene record against the saved panel image, so the publication batch must include those records alongside the strip, crops, and status.

## Requirements

Restore kept artwork exactly and preserve the original borders and gutters. Save full_detail.png and the corresponding individual panel images. Newly generated and regenerated panels start unapproved. Kept panels retain their approval state and lettered images remain immutable.

## Implementation Plan

Extract generated regions with full_background.json and compose them with the kept artwork on the fixed layout. Stage the strip, panel outputs, and state updates together. Recheck the relevant inputs before publishing so a stale or failed job cannot overwrite a newer edit or leave mismatched outputs. Return to Full Comic after saving.

## Testing Plan

Use a recording generator that paints across kept panels and gutters. Compare saved pixels, extracted panels, approvals, and lettered originals. Exercise a concurrent panel edit and an interrupted save. Verify a retry leaves the strip and panels consistent.

## Verification Plan

Run the generation job and editor integration tests for a mixed comic and an all-Keep run. Confirm the success destination shows the saved strip and a generated panel can be opened individually for modification or approval.

## Verification

All 612 comic tests across 79 files passed, along with the editor TypeScript
check. Route tests used a recording generator and real PNGs to verify crops,
kept artwork, lettering, gutters, approval state, and the return to Full Comic.
They also verified stale requests, rollback during a failed save, restart
recovery, and a fresh retry. The CLI regression test verified that saving a
panel scene updates the shared strip. Verification used the editor request
router and a simulated model response.

# User Feedback
The combined image completely disregards the existing background panels. Its supposed to draw the characters on the existing background, not change the background entirely.

## Feedback verification

Full Comic now requests a transparent character layer and composites each selected
panel onto the reviewed background. A route test checks the saved strip and panel
pixels against the expected composite. It also submits a fully painted panel on
an otherwise transparent canvas and verifies that the job fails before replacing
the saved strip. Verification used a recording generator. All 613 comic tests
passed across the suite and a rerun of two CLI test files outside the sandbox.
The editor TypeScript check passed.
