---
status: Ready for Review
plan_order:
  - plans/december_2026/full_comic_detail_gen/01_shared_detail_strip.md
  - plans/december_2026/full_comic_detail_gen/02_panel_selection.md
  - plans/december_2026/full_comic_detail_gen/03_prompt_and_references.md
  - plans/december_2026/full_comic_detail_gen/04_generate_and_save.md
---

# GOAL
Add a new image generation workflow to the Full Comic page which generates the detail of all panels at once.

## Implementation order

1. [Keep the speech-free strip current](01_shared_detail_strip.md)
2. [Choose panels before generating the prompt](02_panel_selection.md)
3. [Review the full-comic prompt and references](03_prompt_and_references.md)
4. [Generate the strip and publish individual panels](04_generate_and_save.md)

# Workflow
Panel borders are fixed by the current comic's `full_background.json`. Use its panel rectangles to place kept artwork in reference image #1, restore kept panels after generation, extract individual panels, and assemble `full_detail.png`. Preserve the background's borders and gutters when composing the strip.

1. the user clicks "Generate Character Detail"
    - this button is disabled until the comic background and character measurements are available
2. On a dedicated panel selection screen, show a thumbnail for each panel with existing artwork. A panel that already has speech is immutable and is locked to **Keep**. For other panels with artwork, offer **Keep** or **Regenerate**. Approved panels default to **Keep**. Existing unapproved panels default to **Regenerate**. Choosing **Keep** preserves their artwork and their unapproved status. Panels without artwork are included for generation.
3. Allow the user to continue with any selection, including **Keep** for every panel. Once the user confirms the selection, build the image prompt and prepare the reference images using those choices.
    - Build the initial image prompt from the current comic's `panels.json`. Extend the single-panel prompt logic in `tools/comic/editor/panelRequest.ts` to cover all panels in reading order. Include the full visual description and character details for each panel being generated. For each kept panel, give its number and a short instruction such as “Panel 2 is already drawn in reference image #1. Preserve it and use it for continuity.” Omit dialogue entirely, including from the context sent to the image model.
4. On the prompt review page, the user can inspect the prepared reference images and edit the full image prompt before submitting it.
5. the LLM generates an image of the full comic with characters present (but no speech)
    - if the user chose to preserve any original panels, they are mechanically re-inserted into the comic, overwriting whatever the LLM might have changed
6. After restoring the kept panels, save the assembled, speech-free strip as `full_detail.png` alongside `full_background.png`. Extract the individual panel images from that same strip and display it on the Full Comic page.
7. After saving the extracted panels, return the user to the Full Comic page. Every newly generated or regenerated panel starts unapproved. Kept panels retain their existing approval state. The user chooses which generated panel to inspect, approve, or modify.

For a panel locked to **Keep** because it has speech, use its last saved speech-free artwork in reference image #1 and restore that same artwork in `full_detail.png` before panel extraction. Preserve the lettered image exactly throughout generation and saving.

## Keeping `full_detail.png` current
`full_detail.png` must always show the latest saved speech-free comic in its current layout. For each panel, use its most recent saved speech-free detail artwork regardless of approval state. If a panel has no detail artwork yet, use its corresponding region from `full_background.png`. Any workflow that changes the current panel artwork or its placement must update the assembled image as part of saving the change, including individual panel edits and regenerations. The Full Comic page displays this updated image.

# Reference Images
The following reference images are included in the image prompt.

1. Comic Background (`full_background.png` with every panel marked **Keep** pasted into its exact position). Build this composite before sending it as reference image #1 so the generator can see the kept artwork. After generation, paste the same original panels back into the output before extracting the individual panels.
2. Character Positions (comic_src\002_when_youre_ready\character_measurements.png)
3. Character Reference (generated, see below)
4. Object Reference (generated, see below)

## Character Reference
- this is a stitched image adding together any character reference images for characters appearing in this comic. We already have logic to do this for a single character.

## Object Reference
- this is a stitched image adding together and object or scenery reference images for items appearing in this comic. There is already logic to do this for the single panel image generation.

