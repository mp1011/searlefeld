---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# GOAL
We tried to use a magenta tone to identify the character but this isn't working. We'll instead have to rely on the agent to erase the background for the transparent image.

# Context
- follows from 02_positional_render.md

# Desired Behavior
- agent draws the character normally, include the background. 
    - the agent is told not to draw shadows or change the background at all, drawing only the character position
- the agent then is told to remove the background, keeping the image the size size but making the background pixels transparent, so that only the character is in the image
