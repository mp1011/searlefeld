---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_image_gen_rework/plan.md
---

# Tweak the Character Image with a Prompt

## Goal
On the Render phase, the user can type a tweak prompt to revise the current character image. If the current image is the onepass render, the agent redraws the onepass using the last version as context. If it is the extracted image, the agent edits only the transparent extracted image, with no background context, and the overlay is rebuilt.

## Context
- Depends on `01_onepass_render.md`; the extracted branch depends on `02_extract_character.md`, and subtask 03 when a transform exists.
- How this differs from **Regenerate** (subtask 01): Regenerate starts from scratch with no previous image. Tweak always passes the latest image as context.
- Existing patterns to reuse: the previous-render context in `characterFull.ts` (`extra.previous` / `extra.tweak`), and `candidateTweakPrompt` in `editor/tweak.ts`, which passes the user's text as quoted JSON data.

## Requirements
1. The Render page has a **Tweak** control with a required prompt once an image exists.
2. **Onepass branch**: the job passes the source image, the reference sheets and the current onepass image (labelled as the current result, for context), plus the tweak text. It writes a new `##_character_{slug}_onepass.png`. The background-preservation instructions from subtask 01 still apply.
3. **Extracted branch**: the job passes only the current `##_character_{slug}_extracted.png`, the reference sheets and the tweak text. It does not pass the source, onepass or overlay image. The output must be the same size and keep transparency. On success, the extracted file is replaced and the overlay is rebuilt, applying any saved transform.
4. A failed tweak (Codex error, wrong size, or an extracted result with no transparency) keeps the previous image and shows the error.
5. The tweak prompt text appears in the job's recorded prompts, like other jobs.

## Implementation Plan
Use one tweak route and job kind, and branch on the entry's current-image field from subtask 02. Copy the current image to a `_previous` temp file before calling Codex, as `renderFull` does today, so the agent edits a copy.

## Testing Plan
- Onepass branch test with a fake Codex: the prompt it receives names the source image and the previous onepass copy, and contains the tweak text as JSON. Afterwards, the onepass file holds the fake output.
- Extracted branch test: the prompt it receives names the previous extracted copy and contains no path to the source, onepass or overlay files. Afterwards, the extracted file is replaced and the overlay pixels match a composite of the new extracted image over the source.
- Failure test: a fake Codex that returns an opaque image in the extracted branch fails the job. The extracted and overlay files keep their earlier bytes.
- Page test: GET of the Render page with an image shows the Tweak form. Without an image, it shows no Tweak form.

## Verification Plan
- The comic tool test suite passes.
- `scripts/work_dot_bat/run-checks.sh` passes.
