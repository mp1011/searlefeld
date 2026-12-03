---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# GOAL
We tried to generate a whole comic image and told the agent to update only a single panel area, but the agent has trouble creating an image the size of the full comic.

# Updates to Referenced Image Slots
1. Panel Basis Image
    - extract this from the most recent full image comic, mechanically taking the region of the desired panel
2. Full Comic 
    - this is the most recent image of the full comic, of which #1 is a subsection
3. Character Measurement
    - this is the image of the full comic background with the character placement guides
4. Character Reference
    - reference image for the character being drawn. If there are multiple character reference images needed, those are stitched into a single image
5. Object Reference
    - if needed, any additional reference sheets for objects in the scene. If multiple reference images are need, those are stitched into a single image

# Generation Update
- prompt the agent to update the panel image in isolation rather than extract it from the full comic
- when the panel image is generated, mechanically paste it onto the full comic image in the correct location
    - if needed, you can resize the image, even if that would change the aspect ratio
    - if the image did need to be resized, tell the user but generate the image anyway

## Research

The previous Panel Detail request used a full-strip snapshot as its edit
target. Its input checks and acceptance flow can also protect an isolated
panel edit. The existing reference sheets group character and object images
separately.

## Implementation Plan

- Crop Panel Basis Image from the same snapshot used for Full Comic. Keep the
  measurement guide in strip coordinates and describe placement in panel pixels.
- Generate an isolated panel and fit it to its layout rectangle. Show the actual
  and fitted sizes when a resize occurs. Publish the strip through the existing
  image acceptance action.

## Testing Plan

Submit basic and reviewed requests through the editor using a fake image generator.
Check attachment order, crop pixels, and both matching and differently sized
results. Compare the strip before and after acceptance and exercise discard
and stale-result rejection.