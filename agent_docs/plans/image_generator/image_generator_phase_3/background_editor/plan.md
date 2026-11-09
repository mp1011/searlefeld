---
status: Done
plan_order:
  - plans/image_generator/image_generator_phase_3/background_editor/01_manual_crop.md
  - plans/image_generator/image_generator_phase_3/background_editor/02_layer_blur.md
  - plans/image_generator/image_generator_phase_3/background_editor/03_remove_agent_background.md
---

# GOAL

A fully manual and mechanical background image maker for the comic panels. No agents involved, agents only create the original source images.

# Context
- this applies only to the Background stage of comic generation. All other stages remain unmodified.

# Old Behaviors to Remove
- agent call to determine area to crop from source image
- ability to ask the agent to generate the background from a prompt
- ability to tweak background image with a prompt

# Detail
- the user chooses a reference image from a dropdown
- cropping is now entirely manual. The user draws the region they want to crop.
    - the rectangle is locked to the aspect ratio of the frame
- the user has the ability to specifically edit each layer, if layers exist for this background image
    - presently the only editting option is to add a blur to the layer. The algorithm doesn't matter but the user should have a slider to determine how much blur to apply, if any.
    - this blur must be done in code, not by the agent. 
- although a flattened image will be created for the user's preview, the actual output of the background stage is the following structure, which should be written to json in the comic folder
    - source image
    - region to crop
    - blur amount of each layer