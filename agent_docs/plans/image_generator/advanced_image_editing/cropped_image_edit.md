---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# GOAL
There is no way in the UI to modify a cropped image. Asking to tweak generates a full image, it doesn't just ask the agent to improve the crop.

Solve this by adding an optional prompt when the user clicks "Use Selected Reference". If an existing crop already exists, pass that as context to the agent.