---
status: Ready for Review
subtask_of: plans/december_2026/crowd_generation/plan.md
---

# Generate and browse anonymous characters

## Goal

Open **Anonymous Characters** from the local Image Creator home page to browse reusable background characters and generate or replace a matching pair of standing and sitting cutouts.

## Context

- Parent acceptance criteria 1–4. This subtask provides the reference library used by Place Characters.
- `tools/comic/editor/views.ts`, `app.ts`, and `actions.ts` cover home navigation and editor routes. `poseGeneration.ts` shows how the editor calls the existing image-generation runner and validates transparent cutouts.
- Follow `agent_docs/03_image_gen.md` for the comic's visual reference conventions.

## Requirements

1. The home page links to a gallery with one image card per generated identifier. The gallery shows both stances and has an **Add New** button, including when the library is empty.
2. **Add New** opens a form with an identifier, a generation prompt and a **Generate** button. Entering an existing identifier shows an overwrite warning before submission. A stale form must also surface the warning if a pair appeared after the form was loaded.
3. Generate produces full-figure standing and sitting samples of the same character, preserving appearance, proportions and clothing across the pair. Both samples are PNGs with transparent backgrounds. The form retains the submitted values and previews so the user can generate again for the same identifier.
4. Publish the two images as `agent_docs/comic_notes/reference_images/character/background/anonymous/{identifier}_stand.png` and `{identifier}_sit.png`. Successful regeneration replaces both. Failure keeps the previous complete pair available.

## Implementation Plan

Use one identifier validator and library reader for the gallery and the later placement picker. Resolve an identifier to its two stance files with the editor's existing reference confinement and serving conventions. Handle case consistently on Windows and reject path segments, reserved file basenames and ambiguous collisions. Expose completed pairs and use versioned preview URLs so replacement appears on refresh.

Use the editor's existing request and generation patterns. Generate standing output into scratch space, then pass it as the identity reference for the sitting render. Validate that both files decode as PNGs and have visible artwork and transparent pixels. Serialize competing writes for the same identifier, validate the current destinations before publishing, and replace the pair together with rollback if publication fails. Refreshing a generation or result page should only observe the job.

## Research

- Project-level editor jobs can retain submitted form values and progress in memory. The shared image runner decodes the staged PNG before transfer, and Sharp statistics can then verify visible and transparent pixels.
- The reference asset route already checks canonical paths. The anonymous library additionally checks destinations and ancestor directories before publication and ties overwrite confirmation to the saved image bytes.

## Testing Plan

- Follow the home and gallery links through the route harness. With two valid pairs and one orphan image, observe two cards, working stance image URLs and the Add New form. Check the empty gallery still offers Add New.
- Submit the form against a fake runner and inspect its sitting request for the generated standing image. Decode the published pair and check dimensions, alpha and exact paths. Regenerate with different fixture pixels and confirm both previews and saved outputs reflect the replacements.
- Submit a duplicate identifier and observe the warning, including a case variant or an identifier created since the form loaded. Exercise invalid identifiers, duplicate requests, a failed sitting render and an opaque output. Check the responses and the actual stored image bytes.

## Verification Plan

Run `npm run comic:editor:check` and `npx vitest run tools/comic/tests/anonymousCharacters.test.ts tools/comic/tests/editor.test.ts`. In a user-managed editor, generate a pair, inspect the cutouts for matching identity and transparent edges, then regenerate the same identifier and confirm the gallery shows the replacement pair.
