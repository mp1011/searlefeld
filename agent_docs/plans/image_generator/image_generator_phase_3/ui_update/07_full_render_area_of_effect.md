---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# GOAL
The Character "Full Render" is supposed to include shadows, but a conflict with the positional rectangle is causing them to be lost. We need better visibility into the positional rectangle

# Detail
- On the full render stage, we need a separate "area of effect" rectangle which is specifically different from the positional rectangle set by the previous stage
- this rectangle represents the region of the image that can be changed by drawing the character. It must, at minimum, include the positional rectangle from the earlier stages, but will expand to accomodate shadows and other effects
- this "area of effect" is a property saved to json for the "Full Render" stage
    - if it is not set, the agent will be prompted to come up with a reasonable rectangle the next time it generates the full render image
    - if there is a rectangle set however, the agent continues to use it until the user manually changes it (see below)
- on the "Full Render" view, add a new button "Show Area of Effect". 
    - this changes to a new view where the user can see, and modify, the area of effect. Similar ui to the positional editor

