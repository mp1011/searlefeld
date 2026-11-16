---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# GOAL
The character full render phase is no longer generating properly. It appears to mostly just be pasting the placeholder image onto the background, rather than redrawing the character properly with shadows and environmental deformations.

This was behaving properly, so there may be an issue with the prompt we are sending to generate the character full render. Previously we suspected that the reason for this regression was the ai didn't realize it was allowed to change pixels outside of the render area. We created an "area of effect" rectangle which is large enough for shadows, but this hasn't improved the image generation at all.