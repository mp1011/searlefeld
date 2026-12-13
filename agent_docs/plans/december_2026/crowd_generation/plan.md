---
status: Ready for Review
plan_order:
  - plans/december_2026/crowd_generation/01_anonymous_character_library.md
  - plans/december_2026/crowd_generation/02_place_anonymous_characters.md
  - plans/december_2026/crowd_generation/03_anonymous_characters_in_panel_detail.md
---

# GOAL
Provide ways to place consistent anonymous, background characters in scenes.

# Acceptance Criteria
1. There is a new link on the main page: "Anonymous Characters"
2. This takes the user to page displaying an image card for each generated anonymous character, plus a button to add new.
3. Clicking "Add New" takes the user to a page where they can enter an identifier and a generation prompt. 
    - putting an identifier that already exists will warn the user that this will overwrite an existing character
4. On this page, the user can click "generate" to create a sample standing and a sample sitting image of a single character with a transparent background.
    - the user can click again to regenerate
    - the images are saved to the folder `agent_docs\comic_notes\reference_images\character\background\anonymous`, with the filenames `{identifier}_stand.png` and `{identifier}_sit.png`
    - existing images of the same filename are overwritten
5. On the comic "Place Characters" page, a dropdown of available anonymous characters appears
    - after selecting a character, the user chooses the stance (standing or sitting) and the layer to draw them into
    - there is also a prompt box with instructions for what to do with this character
    - selecting one will overlay the image onto the scene. The user can drag and resize the placeholder image
6. When the panel detail is generated, the agent is instructed to incorporate the anonymous characters, using the given prompts
