---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/plan.md
---

# BUG
Trying to extract a character image produces an error

# Error Message
Image to composite must have same dimensions or smaller
Retry resumes 000_nvidia.

# Context
- Panel 2 of `comic_src\000_nvidia`, drawing Max's character image

# Example Prompt
Using the comic image C:\Users\mwpas\source\repos\mp1011\searlefeld\comic_src\000_nvidia\57dc3452-d964-42b4-babc-04d3c8642571.onepass.png, produce a 1440x792 pixel PNG (the same size) with a fully transparent background that contains only the drawn character, their cast or contact shadows, and any environmental deformations they cause (such as a cushion compressing under their weight).
Everything else in the image must be fully transparent. Keep the character, shadows and deformations pixel-for-pixel as drawn in the source image, in the same position. Shadows and deformations may be partially transparent so they blend over the original scene.
Include no background, speech bubbles or text.
The PNG must have an alpha channel.
Store the result as a PNG in C:\Users\mwpas\source\repos\mp1011\searlefeld\comic_src\000_nvidia\d3fbd051-3eb5-42fa-9897-bebb091fb684.extracted.png.