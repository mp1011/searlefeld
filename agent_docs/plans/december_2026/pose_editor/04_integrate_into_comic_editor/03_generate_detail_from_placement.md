---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/04_integrate_into_comic_editor.md
---

# Generate detail from committed placements

## Goal

Panel Detail uses the composition the author committed. The Full Comic generation flow can also generate panels from their committed placements.

## Context

Depends on [committing panel placements](02_commit_panel_placement.md). Individual Panel Detail renders and the full-comic request use separate prompt builders. The full-comic flow also supports keeping finished panels and restoring their original artwork after generation.

## Requirements

1. Use the selected panel’s placement PNG as the Panel Detail generation basis and attach it as a reference. Describe the visible pose, position, and scale as the intended composition. Remove the instructions to follow measurement guides.
2. Build the full-comic basis from committed placements for panels being generated and existing speech-free artwork for panels marked Keep. Preserve the existing Keep behavior through publishing.
3. Update readiness messages and request freshness checks for the new inputs. A new comic with committed placements can generate detail without producing the legacy measurement image.

## Implementation Plan

Follow each generation action through review and submission. Update the basis, reference roles, and corresponding prompt text together. Include placement artifacts in the job’s input checks so a changed placement cannot silently publish a stale result. Preserve the existing handling of already-generated speech-free artwork.

## Research

- The Panel Detail form routes whole-panel and individual-character renders through `editor/characterPromptReview.ts`. The individual path keeps a separate strip snapshot for continuity and for publishing the selected rectangle.
- `editor/fullDetailRequest.ts` assembles the basis that `editor/fullDetailPublish.ts` uses to restore kept artwork. This lets Generate and Regenerate areas use committed placement PNGs while Keep continues to use the saved speech-free pixels.

## Testing Plan

Use a placement fixture with distinctive pixels and capture the reviewed request sent to a fake generator. Verify the attached image matches the commit and the prompt describes that image’s role. For a mixed Generate/Keep strip, compare both regions of the submitted basis to their expected images and verify the kept artwork survives publication. Recommit a placement after preparing a request and verify stale work cannot publish.

## Verification Plan

Run the Panel Detail and full-comic request, selection, and publication tests with Vitest from the repository root. Exercise both generation paths in a temporary workspace containing placement PNGs and no measurement guide.
