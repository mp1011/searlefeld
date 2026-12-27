---
status: Ready for Review
subtask_of: plans/character_call/plan.md
---

# GOAL
Identify which characters only appear in overlays and use that information to adjust the generated images.

# Acceptance Criteria
1. On Panel Detail, each character has an "Overlay Only" checkbox, defaulted to unchecked.
2. Panel Detail generation skips marked characters. Their dialogue stays available in Speech.
3. The overlay prompt automatically includes the marked character's expression sheet. The initial workflow assumes one overlay character per panel.

## Research

Panel Detail uses shared visual fields for both whole-panel and full-comic prompts. Individual character requests address the saved cast by index, so skipping overlay-only characters must preserve those indices. Speech reads dialogue directly from the saved panel.

## Context

- `tools/comic/editor/panelView.ts` renders Panel Detail.
- `tools/comic/editor/panelRequest.ts` supplies its shared visual fields.
- `tools/comic/editor/overlayJobs.ts` prepares the overlay image review.

## Implementation Plan

Persist an optional per-panel character flag, filter Panel Detail's visual inputs, and resolve the expression sheet from the reference library when preparing the overlay prompt.

## Testing Plan

Exercise the rendered form, save and reload the flag, inspect the reviewed image prompt and attachments, and verify that the speaker remains in Speech.
