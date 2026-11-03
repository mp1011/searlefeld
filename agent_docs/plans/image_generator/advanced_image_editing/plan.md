---
status: Ready for Review
plan_order:
  - plans/image_generator/advanced_image_editing/01_unified_image_actions.md
  - plans/image_generator/advanced_image_editing/02_previous_image_retention.md
  - plans/image_generator/advanced_image_editing/03_tweak_existing_image.md
  - plans/image_generator/advanced_image_editing/04_choose_reference_any_stage.md
  - plans/image_generator/advanced_image_editing/05_preview_sketches_in_editor.md
  - plans/image_generator/advanced_image_editing/06a_region_edit.md
  - plans/image_generator/advanced_image_editing/06b_fix_seams.md
---

# GOAL
Provide a 

## Current Pattern
After the ai makes an image, the view switches to a seperate "review" panel. 

## New Pattern
- Create a unified creation and modification method for images, offering several distinct methods of generation or modification

# Detail
[When there is no image]
    [Generate Image]
    [Choose Reference Image] (always available, not just for background stage)
    [Generate Preview Sketch (stage only)]
    [Generate Preview Sketch (all stages)]

[When a previous image exists]
    [Regenerate Image (discard current)] - same behavior as "Generate Image". Does not use the previous image as context
    [Tweak Image] - this prompts the user for adjustments. The previous image is given to the agent as context.
    [Edit Region] - see "Region Editor"
    [Choose Reference Image] (always available, not just for background stage)
    [Generate Preview Sketch (stage only)]
    [Generate Preview Sketch (all stages)]

## Previous Image for Reference
- when an image replaces an existing one for the same panel and stage, the last version is saved as `*_previous.png` and may be selected in the comparison viewer
    - only the previous image version is kept, not a full history
    - "Tweak Image" and "Edit Region" explicitly use the pre-existing image in the automatically generated prompt

## Region Editor
- this is a new mode which allows a user to change a rectangular section of the image

### Steps
    1. the user draws the region with their mouse
    2. the user adds a prompt specifying what to change
    3. the LLM generates the full image (not just the region, but the agent is prompted to only affect that area)
    4. the selected region from the new image is overlaid on the original image (no further editing, just a direct paste)
    5. the user is given these options
        [Accept] - the image is saved 
        [Reject] - the image is discarded and we return to step 1 (previous region is still selected but the user can change it)
        [Fix Seams] - uses an automatically generated prompt to attempt to smooth the seams between the new region and original image. Returns to Step 5 for further review.
        
