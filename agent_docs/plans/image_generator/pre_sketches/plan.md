---
status: Ready for Review
---

# GOAL
During the comic creation process, give the user the option of rendering a "sketch" or "inked" version of any panel. This choice is given before any image generating or modifying step.

This can help lock in positions and angles without worrying about preserving minor details.

# Detail
"Sketch" style intentionally omits details, but SIZES, POSITIONS and ANGLES are all 100% faithful. The purpose is to see how characters and objects are laid out in the frame. 

It doesn't need to literally look like a pencil sketch, but it should focus on shape and not on detail.

# Colour versions at the final stage
Sketch panels are never stitched. At the stitch stage, Codex is instructed to create a full-colour `NN_color.png` of each sketch panel (from its speech image), with exactly the same positioning and the true colours of the room and character references. The stitched comic uses those colour versions for sketch panels.
