---
status: Done
plan_order:
  - plans/image_generator/image_generator_phase_3/character_image_gen_rework/01_onepass_render.md
  - plans/image_generator/image_generator_phase_3/character_image_gen_rework/02_extract_character.md
  - plans/image_generator/image_generator_phase_3/character_image_gen_rework/03_reposition_extracted.md
  - plans/image_generator/image_generator_phase_3/character_image_gen_rework/04_tweak_prompt.md
---

# GOAL
Find a better approach to adding the character without altering the background too heavily

# Approaches Tried and Faile
- programatically checking if background pixels are identical: this was too strict, rejecting almost any image
- drawing the whole image and pasting only the region around the character onto the original image: the new image never aligns properly with the background
- rendering a temporary placement image of the character

# Experiment
- given a scene with a character, an agent IS very well able to extract the character into a transparent image, even including shadows

# New Character Design Approach
- first, render the character on the background, prompting the agent not to change any background pixels except for what's directly affected by the character. We know the agent won't get this 100% right but that's okay
    - the source image is either the panel background image, or the last approved character image from another character
    - filename: ##_character_{name}_onepass.png
    - the user can choose [Accept Character Image]
    - or, the user can select [Extract Character]
        - this prompts the agent to make another image, extracting only the character, their shadow, and any environmental deformations into a new image
            - ##_character_{name}_extracted.png <- transparent image
            - ##_character_{name}_overlay.png <- above image superimposed on source image
        - the user can drag or resize the character image. This updates the overlay image
    - the user can tweak the image with a prompt
        - if the last image was the _onepass, this generates the image again, using the last version as context
        - if the last image was the extracted image, the agent update the extracted image itself, without any context of the background, using the last extracted image as context
    -

- 