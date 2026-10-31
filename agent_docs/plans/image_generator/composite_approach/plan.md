---
status: Cancelled
plan_order:
  - plans/image_generator/composite_approach/character_layer.md
  - plans/image_generator/composite_approach/foreground_mask.md
  - plans/image_generator/composite_approach/speech_layer.md
  - plans/image_generator/composite_approach/stitch_revisit_docs.md
---

> **Cancelled:** method proved untenable.

# GOAL
Generate the images as transparent layers, that can be mechanically combined into the final image.

# Previous Approach
- we generated the image in stages:
    1. background
    2. character
    3. speech
    then combined them into a final image
- why this doesn't work: unintended mistakes keep appearing despite best efforts to contain them

# New Approach
- Generate the character and speech images as transparent images, such that they can be overlaid with the original background to form the final image
- overlaying must be done via script, NOT image gen
- use the following images and filenames
    ##_background.png (unchanged from previous approach)
    ##_character.png (character on a transparent background)
    ##_background_and_character.png (mechanical composite)
    ##_speech.png (speech bubbles on a transparent background)
    ##_background_character_speech.png (mechanical composite)

# Complication: Foreground Objects
- the background may include objects meant to be in front of the characters
- i'd like to solve this with some kind of mask
