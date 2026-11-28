---
status: Ready for Review
plan_order:
  - plans/comic_generator_complete_overhaul/01_navigation.md
  - plans/comic_generator_complete_overhaul/02_background_layout.md
  - plans/comic_generator_complete_overhaul/03_measurements.md
  - plans/comic_generator_complete_overhaul/04_panel_detail.md
  - plans/comic_generator_complete_overhaul/05_speech.md
  - plans/comic_generator_complete_overhaul/06_conversion.md
---

# GOAL
The comic generation process is unsustainable and needs to be completely redone.

# Reference Image Improvements
- on the reference image panel, include the relative path to the image for easier copying into prompts.


# Stages
Comic Generation now goes through the following stages. These apply to the whole comic. We no longer hold individual statuses for each panel.

We still show the stages on the top, but now the refer to the whole comic and not the currently selected panel.

The user can still click a panel on the left, but that just selects which panel is the "current" one.

# Stage 1: Panel Review
- The user edits and saves panels.json. All six stages advance when their required artifacts exist, without approval. Returning to an earlier stage keeps its artifact and discards later work.
- Resulting artifact: Panels.json

# Stage 2: Background Generation
- UI is largely unchanged from how it is now.
- Resulting Artifacts: Separate images for each panel, like we have now

# Stage 3: Full Background
- mechanically stitch together the background images
- store, in a json file, the exact dimensions of each panel's image within the full image
- Resulting Artifact: "full_background.png"

# Stage 4: Character Measurement
- similar UI to existing. Rather than make a measurement images per panel, the measured image is added 
- Resulting Artifact: "character_measurements.png" - which is "full_background.png" with the character size reference images added

# Stage 5: Panel Detail
- this is where the user prompts the creation of the currently selected panel
- uses full_background.png, character_measurements.png, and all_characters.png
- Resulting Artifact: all_characters.png
- note that "all_characters.png" always represents the latest image. we no longer maintain seperate images per panel

# Stage 6: Speech
- UI mostly similar to what we have now
- Resulting Artifact: full_comic.png 

## Subtasks in implementation order

1. [Comic-wide navigation](01_navigation.md)
2. [Background generation and strip layout](02_background_layout.md)
3. [Whole-strip character measurements](03_measurements.md)
4. [Panel Detail on shared artwork](04_panel_detail.md)
5. [Panel balloon editing and final strip](05_speech.md)
6. [One-time conversion of existing comic workspaces](06_conversion.md)
