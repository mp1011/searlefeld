---
status: Ready for Review
plan_order:
  - plans/december_2026/background_decoration_phase/01_accept_background.md
  - plans/december_2026/background_decoration_phase/02_adjust_this_panel.md
  - plans/december_2026/background_decoration_phase/03_adjust_remaining_panels.md
---

# GOAL
Add a new phase to the comic generation, after Background Generation, called Background Adjust. This will let the user add decorations and modifications to background images.

In this phase, the user specifies a prompt indicating what changes they'd like to make to the background image for this panel.

The user can accept the existing background image as is without modification.

## Agreed behavior

- Show a **Global prompt** shared by all panels and a **Panel prompt** specific to the selected panel. Use both when generating an adjustment. Editing the global prompt leaves accepted panels accepted.
- **Adjust this panel** generates a preview from this panel’s latest image. A follow-up such as “move the clock left” uses the previous preview as image context.
- Include the other panels’ accepted backgrounds as references, falling back to each panel’s original background until it has an accepted adjustment.
- **Adjust remaining panels** generates a separate preview for every pending panel in one action, using its own image and prompts. An already accepted representative panel can provide a shared visual reference.
- Each preview requires individual acceptance. The user can also accept the original background as is.
