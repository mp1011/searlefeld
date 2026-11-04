---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/manual_speech_editor/plan.md
---

# GOAL
Resolve issues with speech generation.

## Detail
- Allow for multiple speech bubbles for the same character.
    - if there is a blank line in a character's dialogue, treat it as a separator and generate two speech bubbles
- Programatically adjust the font size to fit the speech bubble
    - presently, the speech bubble resizes to fit the text at its default font size, ignoring the desired size