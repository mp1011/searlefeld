---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_image_gen_rework/plan.md
---

# One-Pass Character Render

## Goal
In the Character stage, the character opens directly in a single **Render** phase (no Pre-Render, no region drawing) instead of the old Positional → Full Render pair. One click has the agent draw the character straight onto the source image, and leave the background alone apart from what the character directly affects. The user can regenerate the render, or click **[Accept Character Image]** to approve the character. This is the base the Extract and Tweak subtasks build on.

## Context
- Parent: `character_image_gen_rework/plan.md`. These approaches were tried and dropped: pixel-identity checks, pasting back only the region around the character, and magenta placeholder renders (`character_editor/02_positional_render.md`, `06_background_preservation_and...`).
- Current flow: `CHARACTER_PHASES` in `tools/comic/editor/characterMain.ts` (`pre-render | positional | full | approved`), `CharacterRenderStage` in `characterStore.ts`, `characterPositional.ts`, `characterFull.ts` (`baseWithApproved` builds the cumulative source), the page in `characterStageView.ts`, and routes plus jobs in `actions.ts` / `jobs.ts`.
- **Source image** = the panel background image, or the last approved character image of an earlier character in the same panel (the cumulative scene, as `baseWithApproved` builds it today).
- Decision (user, after review): Pre-Render and the draw region are removed. Placement comes from the character's action text; layer order is a select on the Render form.
- Filename from the parent plan: `##_character_{name}_onepass.png`. `{name}` is `characterSlug(character)` from `characterMain.ts`. `##` is the zero-padded panel index, as other files use.

## Requirements
1. The character phases are **Render → Accepted**. Positional, Reposition/Adjust Position, Area of Effect and Full Render no longer appear in the phase nav or on the page.
2. On the Render phase, **Render** (or **Regenerate** once an image exists, with an optional prompt) starts a job that writes `##_character_{slug}_onepass.png` at the panel's pixel size. Regenerate starts from scratch and does not pass the previous image as context.
3. The prompt passes the source image and the character reference sheets (per `agent_docs/03_image_gen.md`). It also includes the character's action text, layer order and front background layers, plus the optional prompt. It tells the agent not to change background pixels except where the character directly affects them (shadows, deformations). No pixel-diff rejection is applied.
4. The Render page shows only the latest onepass image.
5. **[Accept Character Image]** marks the character approved. Its onepass image becomes that character's approved image, which later characters use as their source and which the panel's Character stage output uses.
6. Sending an approved character back to an earlier phase invalidates the approved images of later characters, as `sendBack` does today.
7. Existing records saved at `positional` or `full` load without error and open in the Render phase.

## Implementation Plan
Collapse the `positional`/`full` stages into one `render` stage, and keep `approved`. Add a `characterOnepass.ts` module that replaces `renderPositional`/`renderFull` as the job body, and reuse `baseWithApproved`-style source building and the front-layer prompt text from `characterFull.ts`. Record which file is the approved image on the entry, so subtask 02 can point it at the overlay instead. Remove positional/placeholder/effect-rect code and its tests where nothing uses them any more. Keep the files under the monolith limit.

## Testing Plan
- Editor test with a fake Codex: POST the render route for a new character. The job runs, `##_character_{slug}_onepass.png` exists, and the GET of the character page shows that image plus Regenerate and Accept buttons. It shows no Positional or Full Render controls.
- Prompt test: the prompt Codex receives names the source image path, the reference sheets, the draw region and the optional prompt text. For a second character, the source is the first character's approved image, not the bare background.
- Regenerate test: with an existing onepass image and a prompt, the prompt Codex receives does not reference the previous onepass file.
- Accept test: POST accept. The character page shows the Accepted phase, and the panel's Character stage can be accepted once all characters are approved.
- Send-back test: sending character 1 back clears character 2's approved state and image.
- Legacy test: a `characters.json` entry with `stage: 'full'` renders the Render phase page with status 200.

## Verification Plan
- `cd tools/comic && npx vitest run` (or the repo's comic test command): all tests pass.
- `scripts/work_dot_bat/run-checks.sh` passes.
