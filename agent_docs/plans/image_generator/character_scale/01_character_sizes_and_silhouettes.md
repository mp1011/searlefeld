---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# Character Sizes and Measure Silhouettes

## Goal
The user can open a "Character Sizes" page in the local comic editor that lists each measurable cast member with their standing and sitting heights in cm and their solid-colour standing and sitting "measure" silhouettes. A button generates or regenerates any missing silhouette with the image agent. The silhouettes are made once and reused by every later measurement page.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`.
- Current heights are prose only, in `agent_docs/comic_notes/reference_images/character/cast-height-reference.md` (Ailan 175 cm, Max 183 cm, Roko 191 cm). Chinese Room is a wall monitor and is **not** a measurable character. Leave it out of this config.
- Decision (user): the image agent generates the silhouettes once from each character's turnaround sheet (see `agent_docs/03_image_gen.md` § Character references). The project config holds the heights.
- Decision: the sitting height is a configured value in cm, not measured from pixels. Default sitting height = 0.72 × standing height, rounded; the user can edit it in the config.
- Pose is a neutral upright standing pose, or a neutral upright sitting pose (seated on an unseen chair, seen from the front). The pose fills the image top to bottom so that the trimmed silhouette's pixel height equals the configured height.
- Editor conventions (CSP forbids inline scripts, `page()`/`escape()` in `tools/comic/editor/views.ts`, jobs in `editor/jobs.ts`, agent via `codex.ts`): see `agent_docs/deep_dives/local_comic_editor.md`.

## Requirements
1. A project-level config file (suggested: `comic_assets/character_sizes.json`, or wherever `comic_assets` lives now) lists each character with `standingCm` and `sittingCm`: Ailan 175, Max 183, Roko 191, with sitting defaults per the rule above.
2. Silhouettes are stored at a fixed path per character and pose (suggested: `agent_docs/comic_notes/reference_images/character/<name>/<name>-measure-standing.png` / `-sitting.png`). Each is one solid opaque colour on a transparent background, trimmed tightly to the figure.
3. A new editor page (linked from the editor index) shows every configured character: their heights and a thumbnail of each pose's silhouette, or a "missing" placeholder.
4. Each pose has a Generate/Regenerate button. It runs the agent as a background job (with the existing active-agent modal/progress pattern), then post-processes the result in code into a solid-colour, trimmed, transparent PNG.
5. An invalid config (missing character, non-positive height) shows a readable error on the page rather than crashing.

## Implementation Plan
- Keep a small pure module (e.g. `tools/comic/characterSizes.ts`) that loads and validates the config and resolves silhouette paths. Later subtasks import it.
- Generation prompt: attach the turnaround sheet as an identity/proportion reference and ask for a full-body front view in the given pose on a plain white background. Then threshold, recolour to one solid colour, and trim with `sharp` in code. Do not trust the model to produce clean alpha.
- Save a `.prompt.json` sidecar next to each PNG, following the existing reference-image convention.

## Testing Plan
- Config loader: given a valid JSON, it returns each character's standing/sitting cm. Given a missing or negative height, it throws an error that names the character.
- Post-processing: given a synthetic PNG (a dark figure on white with margins), the output is a PNG trimmed to the figure's bounding box. Every opaque pixel has the single silhouette colour and the background is transparent.
- Page route: GET returns HTML with each configured character's name and heights. A character with no silhouette file shows the missing placeholder. A character with a file shows an `<img>` for it.
- Generate route: POST starts a job (with a stubbed agent, as the existing job tests do). Once the job finishes, the silhouette file exists at the resolved path.

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- The user opens the editor, visits the Character Sizes page, generates one silhouette, and sees it appear.
