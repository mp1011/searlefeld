---
status: Done
---

# GOAL
Add a more controlled way to adjust a background image with prompts.

# Acceptance Criteria
1. On the main page, there is a new link "Modify Image"
2. This takes the user to a card view of all images under `agent_docs\comic_notes\reference_images`
    - EXCLUDE any path containing the substring "revisions"
    - EXCLUDE any path containing "location_layers"
    - find images recursively and offer All, Character and Location filters. Character and Location show the corresponding top-level folder and its descendants.
3. Clicking a card takes the user to the Edit Page
    - see "Edit Page Layout"
4. When revisions are made to an image, they do not immediately overwrite the existing image. Instead, they are moved to a folder with the same name as the file
    - example: if the file being modified is foo.png, the folder is "foo_revisions"
    - revisions are numbered in 001.png format in incrementing numbers
    - new revisions are always one more than the highest revision currently in the folder, even if gaps exist. Deleting the highest revision allows its number to be reused.
5. The page opens with the original image selected and showing in the main area. Once revisions have been made, the user can click on the revision in the left panel to show it in the main area. This image then becomes the edit basis
6. The user can delete any revision (but not the original)
7. Accepting a revision replaces the original image and keeps the accepted revision. The first acceptance saves the original as `000.png` in the revision folder. Later acceptances preserve `000.png`, which can itself be accepted to restore the original.
8. Revision images are .gitignored, but are not automatically cleaned up
9. Each image other than the current selection, including Original, has a "Compare" action that opens the shared full-size comparison with Side by Side and Flip controls.
10. The page has a prompt where the user can specify what to change. Clicking "Generate" sends an image generation request, using the current image as context.

# Edit Page Layout
Left column: A list of revisions with small previews and the Original marked at the top
Center: 
    Current image, this is either the last generated image, or the basis image to modify.
    Prompt area
    Generate button - upon clicking this turns into a waiting spinner while the image generator works.

# Research

The local Image Creator already serves reference image assets, renders image galleries, and accepts POST forms for generation through the configured Codex runner. Its reviewed image handoff validates the generated PNG before returning it to the caller.

# Context

- `tools/comic/editor/referenceCompare.ts` provides reference discovery and asset URLs.
- `tools/comic/reviewedImage.ts` validates image generation output before publication.

# Implementation Plan

1. Add the reference gallery and edit pages to the local Image Creator.
2. Tie the generation form to the selected image and save successful output as a numbered revision.
3. Add comparison, acceptance, backup, and deletion actions. Keep the revision folders ignored by Git.

# Testing Plan

Drive the editor routes with nested reference fixtures and a fake Codex runner. Observe gallery links and filters, the displayed image and comparison images, the running generation state, and the bytes passed to the runner and written to disk. Verify that acceptance replaces the canonical image, `000.png` can restore it, and deleting the highest revision allows its number to be reused.
