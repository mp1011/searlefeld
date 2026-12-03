---
status: Ready for Review
subtask_of: plans/december_2026/full_comic_detail_gen/plan.md
---

# Keep the speech-free strip current

## Goal

The Full Comic page shows the latest saved speech-free artwork, including changes made in the individual panel editor.

## Context

The editor currently shares all_characters.png with navigation, workspace conversion, and lettering. Some consumers recalculate panel positions. The saved full_background.json defines the fixed rectangles.

## Research

The editor publishes panel scenes through generated-image acceptance, candidate acceptance, and the individual character panel's save action. The shared strip also receives accepted full-comic-based character renders before the panel scene is approved. Existing strips can be read under their original name and migrated when new detail is published.

## Requirements

Use full_detail.png as the canonical shared strip. Read existing workspaces without losing previous edits. Preserve the existing Speech unlock behavior, including when only background artwork exists. Use the last speech-free artwork for lettered panels and the matching background region for panels without detail.

## Implementation Plan

Adapt the existing shared-artwork reader, writers, workspace conversion, navigation checks, and lettering input together. Use the saved layout for placement and cropping. Update the strip and Full Comic view when a saved artwork or layout change affects the composite.

## Testing Plan

Open a legacy workspace and save a panel edit. Compare the displayed strip and lettering base with the edited pixels. Verify neighboring artwork, background-only regions, and gutters against their originals. Repeat the conversion and verify it preserves newer artwork.

## Verification Plan

Run the targeted fullComic, characterOnepass, navigation, and convertWorkspace suites with the new regression cases. Confirm a background-only workspace still follows the existing stage progression.

## Verification

The ten affected suites passed all 88 tests. The route and PNG tests cover
legacy artwork, panel saves, lettering, background restitching, conversion
reruns, and the background-only Speech gate. The editor TypeScript check
also passed.
