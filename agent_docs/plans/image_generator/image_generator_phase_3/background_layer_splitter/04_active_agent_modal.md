---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_layer_splitter/plan.md
---

# GOAL

Let the user see what the agent is doing when it is busy processing a prompt on the background layer splitter page.

# Detail
We have already solved this for the image generation behavior on the comic editor page. Use the same code. If it is not already reusable, refactor it until it is.

# Acceptance Criteria
- when the agent is busy processing the prompt on the background layer splitter page, the user sees a spinner icon
- the user can click on the spinner to view the agent output or kill the agent process
- the user can navigate away from the page and then come back to it later. If the agent is still busy they'll still see the spinner icon
- the whole page does not refresh when the agent is polled