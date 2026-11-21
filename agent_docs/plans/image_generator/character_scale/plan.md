---
status: Done
plan_order:
  - plans/image_generator/character_scale/01_character_sizes_and_silhouettes.md
  - plans/image_generator/character_scale/02_background_floor_editor.md
  - plans/image_generator/character_scale/03_background_reference_character.md
  - plans/image_generator/character_scale/04_ai_floor_estimate.md
  - plans/image_generator/character_scale/05_character_measure_phase.md
  - plans/image_generator/character_scale/06_measured_render_context.md
---

# GOAL
AI image generators are very likely to render characters in the wrong size, relative to the background or to eachother.

So solve this, we'll introduce a programatic "ruler" for each character which scales based on position.

# Size Information
## Character
Create a project level configuration file containing the heights of each character
- Ailan 175 cm
- Max 183 cm
- Roko 191 cm

## Background
- Give each background image a json file that indicates how to translate heights to pixels.
- this contains the following information:
    - floor position. this gives a simplified 3D representation of where the floor is in this image
    - pixel scale - describes how to translate height to pixels
- together, these two things tell us, given where a character is standing and how tall the character is, how many pixels should the character be

# Character Measurement
- this is a new phase of the character render, occuring after panel review.
- We create a solid color "measure" image for each character. This image is not regenerated every time - instead we generate the image ahead of time.
    - a "standing" and "sitting" version of each character is made. Both are a neutral, upright position.
    - the user chooses which pose each character will use for the measurement
- the user can click to drag a character and move them around the scene. Based on the size of the character and the background scale information, the user can see how large the character would appear.
- once the user commits to the positions, the scaled positions are recorded and given as context to the agent during the character generation.

# Background Measurement
- add a new page where the user can see and edit the floor position and pixel scale
    - floor position displays as a wireframe mesh, indicating where the floor can be found
- the user can add a character for reference, and can drag them around the scene similar to the Character Measurement Page
- if there is no floor position saved, allow the ai to try and determine the position itself. After that, the human is responsible for editting the position and scale