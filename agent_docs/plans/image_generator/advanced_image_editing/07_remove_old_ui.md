---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# GOAL
After the agent generates an iamge, we want to immediately return to the comic editor. We no longer want to go to the separate "review" interface.

## Current Behavior
1. user tells agent to generate an image
2. image generated via non-interactive prompt
3. view switches to showing the agent's output with options to "Accept" "Reject" or "Tweak"

## Desired Behavior
1. user tells agent to generate an image
2. image generated via non-interactive prompt
3. user remains on image editor page. Agent's output is shown. Page refreshes to display the options that should be present when an image already exists (as per requirement in other subtasks in this folder)