---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# GOAL
The Codex image tool seems to only allow five reference files, so we must not pass any more than that.

# Detail
Create the following dedicated reference image slots rather than having an arbitrary list.

1. Basis Image 
    - this is the image that will be directly modified
    - this is the most recent image of the full comic
2. Character Measurement
    - this is the image of the full comic background with the character placement guides
3. Character Reference
    - reference image for the character being drawn. If there are multiple character reference images needed, those are stitched into a single image
4. Object Reference
    - if needed, any additional reference sheets for objects in the scene. If multiple reference images are need, those are stitched into a single image

# UI Update
Rather than a dropdown on the "Reference Image" tab, create four buttons to toggle between the four images: Basis, Measurement, Character, Object.

## Research

Full-comic character edits already snapshot the latest shared canvas. Their image requests could also include a clean background, placement guides, character sheets, and arbitrary supplemental files. Preview sketches referenced those files by attachment index.

## Implementation Plan

- Keep the full-canvas basis and measurement as individual images. Tile character and object references into one image per slot and include a tile legend in the prompt.
- Toggle the four slots in Prompt Review and retain the five-image limit at the shared launch boundary.

## Testing Plan

- Compare the reviewed basis and measurement bytes with their originals and decode both reference sheets to check their pixels.
- Verify the review buttons, the exact attachments passed to the launcher, and the preview sketch's tile mapping.

