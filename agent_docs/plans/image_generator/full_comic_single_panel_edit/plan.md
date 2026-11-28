---
status: Done
plan_order:
  - plans/image_generator/full_comic_single_panel_edit/01_full_background.md
  - plans/image_generator/full_comic_single_panel_edit/02_full_comic_character_edit.md
---

# GOAL
We currently generate one image at a time and then stitch them into a single comic. However, this results in inconsistencies between panels. We want to try a different approach where we work on the full comic image.

# Detail
- no change to background generation, this remains one panel at a time
- on the "Full Comic" tab, add a new button "Generate Full Background" which stitches all background images into one reference image
- when drawing characters, the full background image is used as the basis, and the agent is given additional instructions to only modifiy pixels within the region of the comic
- mechanically extract just the panel's region from the image and paste it into the previous panel image, so that we guarantee other panels are not modified