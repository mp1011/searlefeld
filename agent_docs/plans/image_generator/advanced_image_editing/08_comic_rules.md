---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# GOAL
Add a new section to panels.json giving overrall image generation rules for the entire comic, which can be editted in the Panel Review stage

# Detail
- "generation_rules" is a comic-wide property, its not specific to any panel. Regardless, it does appear on the Panel Review UI, similar to the comic title
- its contents, if present, are added to any image generation prompt and marked as extremely important
- after an image is generated, send a review prompt, asking the agent to specifically check for these rules and verify that they were either applied, or that the rule wasn't applicable to this frame. If the agent judges that the image doesn't meet the rules, it will be regenerated
    - only one regeneration attempt, if the new image STILL doesn't match the rules, show it to the user anyway but include a message saying that the agent couldn't match these rules