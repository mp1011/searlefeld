---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# Goal

Make single-character panel requests clearly preserve characters already in the
Panel Basis Image while adding or revising the selected character. Do not add
other characters that are absent from the basis image.

## Evidence

For panel 1 of `002_when_youre_ready`, the basis image contained Roko. The
submitted Max request said to leave an existing Roko unchanged, but also said
“draw only max,” “do not draw roko,” and to use images of the whole cast only
for Max. It described other characters as “scale only.” The generated candidate
omitted Roko. These conflicting cues are a plausible cause, though the model's
reasoning is unknown. The submitted request is in
`comic_src/002_when_youre_ready/logs/024.prompt.md`.

## Research

One-pass requests with panel bounds crop the latest shared artwork. Without
panel bounds, the scene comes from the latest approved character image or the
panel background. A separate previous image in that flow supplies the selected
character's starting appearance for a tweak. The rendered prompt, editable
review form and submitted generator payload make these roles observable using
test images and a fake generator.

## Implementation Plan

- Update `tools/comic/editor/imageRequest.ts` for single-character render and
  tweak requests. Describe the selected character as the only character to add
  or revise, rather than the only character allowed in the final image.
- Make the Panel Basis Image (or the appropriate existing scene for requests
  without panel bounds) the authority for existing content. Explicitly instruct
  the generator to retain every other character already present, including their
  appearance, pose, position and props, in the complete output scene. State that
  excluded characters absent from the basis must not be newly added. Do not
  assume presence merely from panel data, placement boxes, or other references.
- Remove or qualify contradictory exclusions in the opening, Scope, General
  Instructions, other-character placement section, attachment roles and prompt
  preparation instructions. Measurement guides remain for placement and scale;
  other panel images remain continuity references, not a source for adding
  excluded characters. Keep scope precedence and the user's ability to review
  the complete request, without allowing a lower-priority instruction to erase
  a character that should be preserved.
- Check `tools/comic/editor/characterGuide.ts` and other prompt construction
  paths for equivalent wording so generated sections agree. Preserve existing
  whole-panel, extraction and unrelated edit behavior. Do not claim pixel-exact
  preservation is guaranteed by prompt wording alone.

## Testing Plan

- Update prompt tests for single-character render and tweak requests with one
  and multiple excluded characters. Assert preservation when present and no
  addition when absent; check that no unqualified “draw only” or “do not draw”
  instruction contradicts that distinction.
- Cover measured and unmeasured requests, panel-basis and scene attachment
  wording, and prompt preparation. Verify whole-panel and extraction requests
  retain their intended scope. Update affected character one-pass tests.
- Inspect a generated review request for the reported Roko/Max scenario and
  verify the basis and reference roles and complete-scene output are clear.
  Use existing fake-generator tests for the review flow; an actual generation
  can provide additional evidence but cannot guarantee preservation in every run.

## Verification

Replayed the panel 1 Max request in a temporary copy using the saved Full Comic
snapshot and confirmed the resulting crop matched the logged Panel Basis Image
pixel for pixel. The review requested a complete panel, kept Roko when visible
in that crop, and left him out if absent. The measurement and continuity
attachments had separate roles. Fake-generator tests checked the review and
submitted payload. This verifies prompt behavior. Artwork still needs visual
review after generation.
