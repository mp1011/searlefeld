---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# GOAL
Allow the user to edit a prior Character stage. The result should be erasing any later stages for that character.

# Current Behavior 
We get the following message: "This character has already left Pre-Render. Return it to Pre-Render to change its inputs."

# Desired Behavior
If the user commits an earlier stage, it means we're returning to that stage. All future character stages for that character should be removed.