---
status: Ready for Review
subtask_of: plans/december_2026/pose_editor/plan.md
plan_order:
  - plans/december_2026/pose_editor/04_integrate_into_comic_editor/01_choose_and_position_poses.md
  - plans/december_2026/pose_editor/04_integrate_into_comic_editor/02_commit_panel_placement.md
  - plans/december_2026/pose_editor/04_integrate_into_comic_editor/03_generate_detail_from_placement.md
---

# GOAL
Integrate character poses into the Comic Editor

# Detail
This replaces the "character measurement" step. Rather than adding the measurement placeholders, the user selects character poses and manually places them in the scene.

"Character Measurement" is replaced with "Place Characters". The user can choose from any pose defined for the background of that panel. If no poses are available, show a message to the user saying "No poses created".

When the user commits the positions, create a new image, `##_character_placement.png` which is the result of mechanically compositing the character poses into the scene.

On the Panel Detail generation, the prompt no longer needs to be told to follow the character measurement guides. Instead, it uses the placement image as its basis and include it as one of the reference images.