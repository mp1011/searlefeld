---
status: Done
plan_order:
  - plans/image_generator/image_generator_phase_3/background_layer_splitter/01_splitter_page_and_selection.md
  - plans/image_generator/image_generator_phase_3/background_layer_splitter/02_extract_layer.md
  - plans/image_generator/image_generator_phase_3/background_layer_splitter/03_manage_layers.md
---

# GOAL
Create a tool to split a background image into layers.


# Background Layer Splitter
- new page accessible from comic generator index page
- user selects a source image (simple dropdown, listing all files under `agent_docs\comic_notes\reference_images\location`)
- user draws a rectangle around the objects to extract
- user specifies a prompt giving agent additional instructions (like "keep the couch")
- user specified name for the extracted piece
- user specifies a layer order for the extracted piece. This is just an integer and will be later used to determine which parts are in front, or behind. The background image itself is considered to be order 0.

- "Extract" button sends a prompt to the image generator asking it to create a new image, with the same dimensions as the original. All pixels outside the selected region are to be transparent, and inside the selected region, use the given prompt to erase the pixels around the image
    - the result of this is a new image, which is all transparent except for one object
    - mechanically, we can test the following: 
        - is the image the same size as the original?
        - is the new image NOT fully transparent?
        - is the new image transparent outside of the selected region?
        - if the new image is superimposed over the original, is it nearly pixel-identical?

# UI Acceptance Criteria
- the user is able to see all the extracted regions from the original source image
- the user can delete a layer
- the user can edit the name or ordering of a layer

# Data Acceptance Criteria
- image layers are saved to agent_docs\comic_notes\reference_images\location_layers
- a json file keeps track of which layers belong to which original piece, their name and layer order
- the image and the json explaining it are in the same folder and differ only by extension
