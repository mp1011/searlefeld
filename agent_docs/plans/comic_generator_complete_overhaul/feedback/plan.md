---
status: Ready for Review
plan_order:
  - plans/comic_generator_complete_overhaul/feedback/prompt_review.md
  - plans/comic_generator_complete_overhaul/feedback/preview_sketch.md
  - plans/comic_generator_complete_overhaul/feedback/background_generation.md
  - plans/comic_generator_complete_overhaul/feedback/character_measurement.md
  - plans/comic_generator_complete_overhaul/feedback/background_layer_splitter.md
---

# GOAL 

## Top BreadCrumbs
- The breadcrumbs (1. Panel Review, 2. Background Generation 3. Full Background, etc) should display as a horizontal list.
- Completed, the active, and not yet reached phases should appear visually distinct
- a previous UI for the panel based breadcrumbs still exists and should be removed

# Panel Review
- don't show the "Mode" or "Reference Path"
- rename "Save and Remove this Character" to "Remove this Character"
- rename "Save and add character" to "Add Character"

# Sketch Preview
- do a "one-shot" image generation, don't ask the user to review the prompt and don't check for missing references

## Research

The editor renders both a comic-wide stage list and legacy panel navigation. Panel Review currently submits background mode and reference fields alongside the editable descriptions. The full-comic preview uses a separate reviewed request for each panel.

## Implementation Plan

- Style the comic-wide stages as a horizontal list and use it to reach each stage's editor controls.
- Hide the background mode and reference path in Panel Review while preserving saved values. Rename the character actions.
- Start sketch generation from the initial POST. Generate the full-comic preview as a single image using the saved layout.

## Testing Plan

Exercise the rendered editor routes, submit Panel Review forms, and record image generation calls with a fake launcher. Check publication and preservation of existing artwork on failed generation.

The route tests also cover entering Character Measurement when an older workspace
has a full background and no saved navigation stage. The full-sketch test checks
that the request links each cast member to the correct attachment across panels,
including when some reference sheets are absent.
