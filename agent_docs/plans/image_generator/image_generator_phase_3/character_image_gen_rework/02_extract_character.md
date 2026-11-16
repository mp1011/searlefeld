---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_image_gen_rework/plan.md
---

# Extract Character from One-Pass Render

## Goal
On the Render phase, the user can click **[Extract Character]**. The agent then lifts only the character, their shadow and any environmental deformations out of the onepass render into a transparent image. The editor composites that image onto the untouched source image and shows the result. Accepting at that point approves the composite, so the background stays pixel-exact outside what was extracted.

## Context
- Depends on `01_onepass_render.md`.
- Parent plan experiment: an agent reliably extracts a character, shadows included, into a transparent image.
- Files from the parent plan:
  - `##_character_{name}_extracted.png`: a transparent PNG at the panel's pixel size.
  - `##_character_{name}_overlay.png`: the extracted image composited over the **source** image (the background or the previous approved character image, never the onepass render).
- Existing helpers: `layerExtract.ts` / `layers.ts` (transparency handling) and `backgroundRender.ts` (sharp compositing with `ensureAlpha`).

## Requirements
1. The **[Extract Character]** button shows on the Render phase once a onepass image exists.
2. Extraction runs as a job. It passes the onepass image to the agent and asks for only the character, their cast or contact shadows and environmental deformations, on a fully transparent background, at the same pixel size. It writes `##_character_{slug}_extracted.png`. A result with the wrong size, or with no transparency, fails the job with a clear error and keeps the previous files.
3. After extraction, the editor builds `##_character_{slug}_overlay.png` itself (no agent involved): the source image with the extracted image over it. Background layers whose order is at or above the character's layer order are then composited on top, so the layer order still applies.
4. The Render page shows the overlay image once one exists, and notes that it is the extracted version. The user can still go back to the onepass version by regenerating.
5. **[Accept Character Image]** approves the overlay when the latest image is the extracted version, and the onepass image otherwise. Later characters use the approved file as their source.
6. Regenerating the onepass render deletes the stale extracted and overlay files.

## Implementation Plan
Add an extract job kind and an `extractCharacter` module next to the onepass module. Keep the overlay compositing in a pure function, `(sourcePath, extractedPath, frontLayers, transform?) → Buffer`, so subtask 03 can reuse it with a position and scale. Record on the character entry which image is current (`onepass` | `extracted`) and drive the page and Accept from that.

## Testing Plan
- Job test with a fake Codex that writes a transparent PNG: after the extract job, the extracted file exists, and the overlay file's pixels equal the source image wherever the extracted image is transparent. Where it is opaque, they equal the extracted pixels.
- Layer-order test: given a front layer above the character, the overlay shows the front layer's opaque pixels over the extracted character.
- Validation test: a fake Codex that writes a fully opaque image, or one of the wrong size, makes the job fail with an error. The previous onepass image is still there.
- Page test: GET of the Render page after extraction shows the overlay image and the Extract and Accept controls.
- Accept test: accepting after extraction makes the overlay the approved image. A second character's render prompt receives the overlay as its source.
- Regenerate test: regenerating removes the extracted and overlay files, and the page shows the onepass image again.

## Verification Plan
- The comic tool test suite passes.
- `scripts/work_dot_bat/run-checks.sh` passes.
