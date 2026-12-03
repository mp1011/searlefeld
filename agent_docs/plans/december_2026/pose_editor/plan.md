---
status: Ready for Review
plan_order:
  - plans/december_2026/pose_editor/01_create_and_reopen.md
  - plans/december_2026/pose_editor/02_generate_and_refine.md
  - plans/december_2026/pose_editor/03_reposition_and_save.md
---

# Goal
Pre-define specific poses for characters, relative to specific background, which the user can dynamically position around the scene.

# UI
1. Link on the main page: "Pose Editor"
2. User then selects which background to edit poses for. This shows as a cards listing any background from `agent_docs\comic_notes\reference_images\location` which has scale information defined.
3. Clicking a background takes the user to the Pose Selector for that background. This displays as cards showing the existing poses, plus a button to add a new one.
4. Clicking an existing pose or the "Add Pose" button takes the user to the Pose Editor
5. The Pose Editor is similar to the Character Measurement UI. The user chooses which character, which reference pose (standing, sitting), and which layer to use. The user drags the measurement siloette into the desired position.
    - the user also specifies a name of the pose
6. The Pose Editor contains a prompt box where the user can give details about how the pose should look.
    - the prompt box has a checkbox "Use Existing Pose Image as Context"

# Image Generation
- The AI generates a pose image for the character based on the measurement position and the user's prompt.
- the user DOES NOT REVIEW this prompt. It goes straight to generating the image.
- the image prompt is told to make a transparent PNG containing ONLY the character, at a viewing angle that would fit into the background

# Editor
- once the ai generates the pose, it is composited onto the image. The user can click to drag the character to a new location, and the character size changes according to the background's scale detail. The user will look to make sure the character looks appropriate at different positions.

## Agreed behavior

- Each pose belongs to one character on one background. Two characters sitting at the same counter require two separately created poses. Copying poses and placing poses into comic panels are outside this plan.
- Use the Character Measurement page's placement, layer, and scale logic for both the silhouette and the generated character.
- Checking “Use Existing Pose Image as Context” adds the current cutout to the generation request's reference images. Leave it out when unchecked.
- Keep the current cutout visible during regeneration. Replace it in the editor immediately on success. On failure, keep the current cutout available for another attempt.
- Dragging previews a placement. Save records the current position, and reopening the pose restores that saved position.
