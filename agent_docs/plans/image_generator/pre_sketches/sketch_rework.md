---
status: Ready for Review
subtask_of: plans/image_generator/pre_sketches/plan.md
---

# GOAL
After reviewing sketch style, it doesn't help to do it stage by stage. "Sketch" will instead be used holistically to give an early version of the whole panel (background, characters, speech).

# Detail
- Before starting a panel, ask the user "Generate whole panel sketch?"
- if no, continue to normal panel generation
- if yes, generate entire panel from panels.json info
- ask the user if they want to tweak the image interactively, or update panels.json and generate again
- user has the option reject the sketch and continue, or accept the sketch and continue. Either way moves onto the normal panel generation, but if they want to keep the sketch the file is left available as a reference.