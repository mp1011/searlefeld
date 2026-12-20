---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/plan.md
---

# Adjust this panel

## Goal

Generate and refine one panel’s background before accepting it.

## Context

Build on subtask 1. The selected panel’s preview can be refined before acceptance.

## Research

The Background Adjust view and its acceptance route already work with panel-specific image digests. Full Background and character tools consume panel backgrounds independently, so both need the saved selection. The editor’s reviewed image runner supports ordered image attachments and validates the generated PNG before transfer.

## Requirements

Show Global prompt and Panel prompt boxes. Share the first across panels and retain the second per panel. Adjust this panel uses both. Editing the global prompt preserves previous acceptances.

## Implementation Plan

Generate a preview using the latest selected-panel image as the edit target. Attach every other panel’s accepted background or its original as a reference. Promote the preview to the downstream background only on acceptance. Keep the original available for acceptance.

Store prompts and the preview and acceptance selections in `status.json`. Store generated PNGs by digest so publishing another preview does not overwrite an accepted image. Resolve the saved selection for stitching and character work. Use a contact sheet when the other panels exceed the attachment limit.

## Testing Plan

Use a recording image generator with distinct fixtures. Switch panels and check prompt values. Generate twice and check that the second edit receives the first preview. Check accepted and original reference selection, then accept and verify which image the next phase receives.

The route regression also reloads the editor between edits, verifies a prompt-only save preserves approval, and checks stitched pixels after accepting two previews and one original.

## Verification Plan

From the repository root, run `npm test` and `npm run comic:editor:check`. The behavior tests above and the editor type check must pass.
