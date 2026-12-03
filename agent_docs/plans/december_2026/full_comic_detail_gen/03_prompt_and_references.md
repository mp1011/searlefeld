---
status: Ready for Review
subtask_of: plans/december_2026/full_comic_detail_gen/plan.md
---

# Review the full-comic prompt and references

## Goal

After confirming panel choices, the user can inspect the actual reference images and edit the full prompt before submission.

## Context

Reuse tools/comic/editor/panelRequest.ts and the existing review and reference-sheet logic. Input files belong to the current comic workspace.

## Research

The editor already persists reviewed requests with image digests and revisions.
Its single-panel context catalog can contain lettered artwork, so full-comic
review supplies only its prepared attachments. Legacy workspaces may have
speech-free detail in the shared strip or in individual character-stage images.

## Requirements

Build visual instructions from panels.json in reading order. Give panels being generated their visual descriptions and character details. Identify kept panels by number with a short continuity instruction. Omit dialogue from the prepared text and model context.

## Implementation Plan

Compose reference #1 from full_background.png and the last speech-free artwork of every kept panel at its saved rectangle. Use the current comic’s character_measurements.png as reference #2. Stitch character references for the comic as #3 and its object and scenery references as #4. Present these inputs with the editable prompt using the existing review flow.

## Testing Plan

Prepare a mixed comic with distinctive dialogue, a lettered kept panel, and repeated characters and props. Check the prepared text and reference pixels, including the uncovered background where panels will regenerate. Edit the prompt and inspect the request passed to a recording generator.

## Verification Plan

Run the targeted prompt-review and reference preparation tests. Verify the submitted request carries the reviewed text and images, with the lettered panel represented by its speech-free art.

## Verification

The 79 comic test files passed all 606 tests, and the editor TypeScript check
passed. The full-comic route tests checked rendered reference pixels, prompt
order and dialogue exclusion, restored review state, edit and submit behavior,
and stale artwork rejection. A recording generator verified the exact handoff.
The result is available as a preview pending the strip and panel publishing
subtask.
