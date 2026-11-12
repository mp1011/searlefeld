---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# GOAL
Following from 'agent_docs\plans\image_generator\image_generator_phase_3\ui_update\05_character_edit_page_phases.md', the character phase pages are too complicated. 

# PAGE DETAIL
## Pre-Render
- we don't need both a "save inputs" and "confirm pre-render", just "confirm pre-render" which does both

## Position
- don't need "return to pre-render" because now we have the navigation buttons above
- don't need "save placeholder", saving is done when the user clicks "Confirm Positional"
- display only one image: the generated image for the Position phase
- below the image, have a "Regenerate" button with an optional prompt. Clicking this creates a new Positional image, including the additional prompt if given. the last image is NOT given for context, this regenerates from scratch
- have a "Reposition Character" button. Clicking this moves to an "Adjust Position" page
    - this lets the user move and scale the image, which directly scales the preview image
    - clicking "Commit Position" returns to the "Position" view with the image having been redrawn in the new position

## Full Render
- don't have the "return" buttons since we have the navigation buttons above
- add an optional prompt which gets added when the user clicks "Render Full" which the user can use to rerender the image
- only one image, the generated full render for the frame