---
status: Ready for Review
---

# GOAL
Update the image prompt and reference images for generating panel detail.

# Reference Images
1. Background with Characters. This shows the background and the position of the characters. You will adjust their pose according to the panel instructions.
2. Background, without Characters. Use this as a reference if you need to reposition the character.
3. Character Reference Sheet (this already exists, keep it the same)
4. Object Reference Sheet (this already exists, keep it the same)

# Generation Instructions
The prompt should instruct the agent to generate the full panel image. Preserve the background (Reference image #2) except for shadows and couch depressions from the characters sitting. The Background with Characters (Reference image #1) tells you where the characters are located and their size, but use the panel description to decide what pose to draw them in.
## Research

Full-detail preparation composes selected placements and kept artwork into a temporary strip; the clean full background is already available and tracked in the request context. The route test observes the reviewed prompt, ordered image previews, and submitted inputs.

## Implementation Plan

Attach the clean background after the composite, retain the reference sheets, and direct generation to use panel descriptions for poses while preserving the clean background and kept panels.

## Testing Plan

Exercise the full-detail review route with distinct pixels in each input, verify image order and prompt instructions, then run the focused suite and editor type check. Manual review requires the user-managed editor; no heavy suite is configured.

# Feedback
The generated image is fairly close, but it did not preserve the location and size of the couch or the size of the characters. It needs to more strongly use the "Background with Characters" image as a reference