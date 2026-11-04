---
status: In Progress
---

# GOAL
After the AI generates the speech bubbles, allow the user to move and resize them

# Detail
- if we are not doing so already, generate speech bubbles as transparent overlays which can be placed on top of the character image
- add an "Edit Speech Positions" to open the editor. The editor allows the following manipulations
    - click and drag a speech bubble into a new location
    - resize a speech bubble (in the preview this will just do a naive resize)
    - reposition the tail of a speech bubble
    - out of scope: the user won't be able to add or delete speech bubbles
    - "Confirm Adjustments" button will then cause the AI to regenerate the speech bubbles at the new locations