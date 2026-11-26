---
status: Ready for Review
plan_order:
  - plans/image_generator/prompt_review/prompt_review_ui/01_docked_character_workspace.md
  - plans/image_generator/prompt_review/prompt_review_ui/02_current_character_selector.md
  - plans/image_generator/prompt_review/prompt_review_ui/03_image_view_switcher.md
  - plans/image_generator/prompt_review/prompt_review_ui/04_hamburger_actions_menu.md
  - plans/image_generator/prompt_review/prompt_review_ui/05_unified_prompt_panel.md
  - plans/image_generator/prompt_review/prompt_review_ui/06_prompt_review_layout.md
  - plans/image_generator/prompt_review/prompt_review_ui/07_generated_image_review_controls.md
---

# GOAL
The user interface for prompt review is very hard to use, even though it is mostly functional. Our goal is a more user friendly experience, without sacrificing any functionality.

# Context
The new user interface applies to the Character generation phase of a panel

# Main UI Layout
- Left Panel: Card for each panel plus one for full comic. This already exists
- Right Panel: Comparison panel. This already exists
- Middle Panel: Full height panel. The page itself does not scroll, so that the user always sees the controls
    - latest image
        - either shows the latest image for the character, or the whole panel depending on "Current Character" selection
        - fills to fit the screen.
        - contains buttons to flip between the following images
            - background image
            - character measurement image
            - current character image
    - prompt panel, bottom docked above the controls panel (described below)
        - expandable prompt line
        - checkbox "Use Existing Image as Context"
            - this replaces the separate "Tweak" and "Prompt" buttons
        - "Generate" button (goes to Prompt Review Layout)
    - bottom docked controls panel:
        - Hamburger Icon with following sub-menu options:
            - Measure Characters
            - Extract Current Character
            - Accept Character/Accept Panel (depending on selection for Current Character)
        - Current Character 
            - replaces the individual "Edit X" buttons
            - "All" option in which no particular character is selected
        - Character Layer

# Prompt Review Layout
    - replaces the middle panel only
    - page itself does not scroll
    - Top: Image
        - button to switch between previous image and current generated image (once it exists)
    - Tabbed layout:
        - Full Prompt shows as a independently scrolling panel. Include a "copy to clipboard" option.
        - Reference Images
    - Bottom Docked controls panel
        - [Refresh Prompt] (rename of Save Review Edits)
        - [Generate Image]
        - if image is generated, include these buttons:
            - Discard image
            - Accept image
            - Resize and Accept Image (shows if generated images did not match dimensions)
     