---
status: Ready for Review
plan_order:
  - plans/image_generator/advanced_image_editing/manual_speech_editor/01_code_drawn_bubbles.md
  - plans/image_generator/advanced_image_editing/manual_speech_editor/02_speech_position_editor.md
  - plans/image_generator/advanced_image_editing/manual_speech_editor/03_tail_repositioning.md
  - plans/image_generator/advanced_image_editing/manual_speech_editor/04_bubble_dialogue_sync.md
  - plans/image_generator/advanced_image_editing/manual_speech_editor/05_ai_suggested_positions.md
---

# GOAL
After the AI generates the speech bubbles, allow the user to move and resize them

# Detail
- if we are not doing so already, generate speech bubbles as transparent overlays which can be placed on top of the character image
- add an "Edit Speech Positions" to open the editor. The editor allows the following manipulations
    - click and drag a speech bubble into a new location
    - resize a speech bubble (in the preview this will just do a naive resize)
    - reposition the tail of a speech bubble
    - out of scope: the user won't be able to add or delete speech bubbles
    - "Confirm Adjustments" button will then cause the AI to regenerate the speech bubbles at the new locations

      Before I write the plan files, here's the proposed breakdown. The task-breakdown steps say to get your review
  first. Each subtask is about a day of work or less, and each has a part you can see in the editor.

  ## Proposed subtasks
  01 — Code-drawn speech bubbles with default placement

  • What you see: "Generate speech" on an inked panel makes clean bubbles straight from dialogue, with exact
  spelling and no AI call. They're stacked along the top in reading order, with tails pointing down toward each
  speaker's side.
  • Scope:
      • Add an optional bubbles list to each panel in panels.json (speaker, box, tail tip). Older files without it
      still load.
      • The drawing code builds an SVG and renders it with sharp, using a bundled free comic font whose text is
      turned into outline shapes with opentype.js. It wraps lines and sizes bubbles to fit the text.
      • It writes NN_speech.png and the composite exactly as today, in both the CLI speech step and the editor.
      • Panels with no dialogue still get an empty layer. Sketch panels don't change.

  02 — Speech position editor: move and resize

  • What you see: an "Edit Speech Positions" button opens a live preview over the character image. You can drag
  bubbles and resize them from the corners. Text re-wraps live, because the preview uses the same drawing code as
  the saved image.
  • Scope:
      • "Confirm Adjustments" saves the new boxes to panels.json and re-renders the layer and composite.
      • It clears this panel's speech approval, the same as the existing revisit rules.
      • Bubbles can't be added or deleted.


  03 — Tail repositioning
  • What you see: each bubble has a tail-tip handle you can drag. The tail shape follows it and is attached at the
  nearest edge of the bubble.

Resume with -c (or command below):
agy --conversation=382b6e7f-f785-46df-b4f6-bcad7b52aaee


  04 — Keeping bubbles in sync when dialogue changes

  • What you see:
      • Changing a line's text keeps its bubble where it is and just re-sizes it.
      • Adding or removing a speaker adds a bubble in the default position or drops the old one.
      • The editor never shows bubbles that don't match the current dialogue.


  05 (optional) — AI-suggested starting positions

  • What you see: "Suggest positions" asks the AI to look at the panel and return only coordinates for each
  bubble's box and tail tip, replacing the default stacking. You can still fine-tune them in the editor.

  Order: 01 → 02 → 03. Subtask 04 can start any time after 01. Subtask 05 is last, if you keep it.

? What should happen to the existing AI-drawn speech path?
> (Recommended) Remove it — code-drawn bubbles replace AI speech for inked panels
? Include subtask 05 (AI-suggested starting positions)?
> (Recommended) Yes, as the last optional subtask
? Font choice?
> (Recommended) Let the agent pick a free, openly licensed hand-lettered comic font (e.g. Comic Neue) and bundle it
? Does the subtask breakdown look right to write as plan files?
> Yes, write the plan files

○ Thought for 7.3s (I need to write the test files, and I see there's an existing pattern at tools/comic/tests/ed...)
● Ran 2 commands (Get-Content scripts/... · (Get-Content package...) (ctrl+o to expand)
