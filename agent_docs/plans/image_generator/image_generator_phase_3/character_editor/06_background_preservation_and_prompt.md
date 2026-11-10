---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# GOAL
- Update the "Full Render" to allow a "tweak" prompt that adjusts the image.
- Ensure the background is not changed

# Image Tweaking
- let the user specify a prompt after the full render that will make the ai regenerate the image, using the original as context

# Background Preservation
- we'll use a combination of mechanical and agentic image generation to keep the background the same
- have the ai draw a rectangle around each character, big enough to include any shadows or environmental alterations but no bigger than that
- programatically ensure the pixels outside of these rectangles are not significantly modified
- within the rectangle, instruct the agent to try its best to preserve the background pixels except where they intentionally need to change, such as shadows or material deformation