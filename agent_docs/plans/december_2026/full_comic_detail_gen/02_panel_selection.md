---
status: Ready for Review
subtask_of: plans/december_2026/full_comic_detail_gen/plan.md
---

# Choose panels before generating the prompt

## Goal

Generate Character Detail opens a dedicated selection screen where the user chooses which artwork to keep.

## Context

Selection precedes all prompt and reference preparation. Existing approval and speech state apply per panel.

## Research

The Full Comic page is stage 7 in `tools/comic/editor/panelView.ts`. Character Detail approval is stored under stage 5 in `status.json`. Silent panels can have a transparent speech layer or a speech composite identical to their character artwork. Some older workspaces only have detail in the shared strip.

## Requirements

Enable the entry button when the comic background and character measurements are available. Show thumbnails for existing art. Default approved artwork to Keep and unapproved artwork to Regenerate. Include missing artwork for generation. Lock lettered panels to Keep. Allow Continue with all panels kept.

## Implementation Plan

Use existing editor state to derive the choices and carry the confirmed selection into prompt preparation. Distinguish actual lettered artwork from dialogue scripted in panels.json.

Render the selection as a read-only GET and send it to `/full-detail/prepare` on Continue. Validate the panel revision and fixed choices against saved state. The route receives the confirmed choices for the prompt-and-references subtask.

## Testing Plan

Exercise the entry point with either prerequisite missing and with both present. Open a mixed comic and check its defaults, thumbnail contents, and speech lock. Change an editable choice and confirm it. Confirm an all-Keep selection as well.

## Verification Plan

Run the editor route and UI tests covering the button and selection form. Verify the confirmed choices reach the next step and opening selection alone does not prepare a prompt.
