---
status: Ready for Review
plan_order:
  - plans/image_generator/image_generator_phase_3/ui_update/01_background_main_page.md
  - plans/image_generator/image_generator_phase_3/ui_update/02_background_crop_page.md
  - plans/image_generator/image_generator_phase_3/ui_update/03_background_layers_page.md
  - plans/image_generator/image_generator_phase_3/ui_update/04_character_main_page.md
  - plans/image_generator/image_generator_phase_3/ui_update/05_character_edit_page_phases.md
---

# GOAL
The new Background and Character editors are functional (somewhat) but their interface is unwieldy

# Background Editor
- On the initial screen, the user sees the background panel image (if it has been generated) and the reference image selector
    - no other images show
    - below the image are the following buttons: [Edit Crop] [Edit Layers] and [Approve Panel Background]
- [Edit Crop] changes to the cropping editor. This shows two images, on the left is the full reference image, on the right is the cropped output. The user draws the crop region on the left image
    - the crop dimension inputs show underneath the images
    - the page has an "Apply" button to commit the change and a "Cancel" to undo. Either way returns to the background panel editor page
- [Edit Layers] changes to the layer editor, where the user can set the blur level of each layer
    - this editor has only one image, which updates in real time as the user changes the blur amound
    - this page also has an "Apply" and "Cancel" button

# Character Editor
- the main page shows the latest character image generated for the panel. This is the only image
- for each character, there is an [Edit <character>] button
- there is a [Composite Character Images] button
- there is an "Approve Panel Character" button to commit the current image
- clicking the edit button goes to the character edit page
    - this contains a button for each phase of the character image, with the phases not yet reached grayed out
    - the user may click on any earlier phase to return to it
    - clicking a phase brings up the ui for that phase and character
    