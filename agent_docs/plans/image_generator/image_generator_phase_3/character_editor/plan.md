---
status: Done
plan_order:
  - plans/image_generator/image_generator_phase_3/character_editor/01_pre_render_inputs.md
  - plans/image_generator/image_generator_phase_3/character_editor/02_positional_render.md
  - plans/image_generator/image_generator_phase_3/character_editor/03_placeholder_editing.md
  - plans/image_generator/image_generator_phase_3/character_editor/04_full_render.md
  - plans/image_generator/image_generator_phase_3/character_editor/05_final_acceptance.md
---

# GOAL
Overhaul the Character stage of comic generation to add more manual control.

# Rendering stages
Rendering occurs in the following stages, per character. The user can go back to any previous stage. When the user is satisfied with the current stage there will be a "Confirm <stage>" button to advance to the next

1. Pre-Render
    - for each character in this panel, the user can specify the following
        - layer order, determines which background elements appear above the character. The character appears above any background layer with the same or lower layer order
        - draw region, the user draws a rectangle on the background image in which to draw the character
        - additional prompt for the agent

2. Positional Render
    - the agent generates a flattened image with the character drawn in the desired location, in the desired layer. 
    - however, the character is drawn in a magenta tone
    - after the image is generated, the character is extracted as its own layer with only the character showing
        - the intention is to do this programatically using the magenta color as a key
    - the user can then move and resize the magenta-placeholder until its in the desired position

3. Full Render
    - the agent draws the full color version of the character image. All pixels outside of the character rectangle should be identical to the base image, and the agent should be instructed to try its best to match the background pixels inside the character region
    - confirmed this stage moves to "Approved Character"

4. Final Acceptance
    - when all characters in the panel are approved, the Character stage of the panel itself is approved