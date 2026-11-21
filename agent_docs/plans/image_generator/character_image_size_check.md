---
status: Not Started
---

# GOAL
Make character image generation less vulnerable to sizing errors.

# Detail
- When generating a character image, the prompt may fail with this message: "Rendered image dimensions must match the panel." This would be due to the resulting image not matching the expected size.
- however it does not show the user the image, or the size it was rendered at.

# Proposal
- When the size doesn't match, show the user the image anyway with a message indicating the actual and desired size.
- Give the user these options:
    - automatically resize the image to the target size (done via script)
    - accept the image as is
    - retry the image prompt

