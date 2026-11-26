---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Unified prompt panel with "Use Existing Image as Context"

## Goal
Above the docked controls there is one prompt panel: a one-line prompt box that expands for longer text, a **Use Existing Image as Context** checkbox, and a **Generate** button. It replaces the separate Render/Regenerate prompt form and the Tweak form. Generate always leads to the Prompt Review layout (subtask 06).

## Context
- Depends on `01_docked_character_workspace.md` and `02_current_character_selector.md`.
- Today, a selected character has two forms:
  - `POST /character-render`: `tweak` is an optional prompt, and `layerOrder`. It starts a one-pass render that never passes the previous image. It is disabled with a "Measure panel N first" link when the character is measurable but unmeasured.
  - `POST /character-tweak`: `tweak` is required, and the existing image is passed as context.
  Both prepare a prompt review (`characterPromptReview.ts`, `job.onepass` / `job.tweakImage`).
- With "All" selected, the panel-level generation today is `POST /comics/:name/character` (whole-scene render with an optional `instructions` field, which goes through prompt review with `flow: 'scene'`). With the checkbox set, it should use the held/published scene as context, the same way tweaking a scene candidate does (`prepareCandidateTweak`). If that route does not exist for a published (not held) scene, note it in a Research section and decide on the smallest route that supports it.
- The expandable prompt line can be a `<textarea rows="1">` with CSS `field-sizing: content` and/or a `:focus` height. Do not use inline JS.

## Requirements
1. The prompt panel shows the prompt field, the checkbox (unchecked by default, and disabled when no existing image exists) and Generate.
2. With a character selected, checkbox off → `/character-render` with the prompt. Checkbox on → `/character-tweak` with the prompt. Checkbox on with an empty prompt is rejected with a readable message (as Tweak requires text today).
3. With "All", Generate starts the whole-panel character render with the prompt as extra instructions. The checkbox on means the current panel image is used as context.
4. Generate is disabled, with the "Measure panel N first" link, when the selected character needs measuring (current rule).
5. There are no separate Render, Regenerate or Tweak buttons on stage 5.
6. After Generate, the user lands on the prompt review (preparation spinner, then review) as today.

## Implementation Plan
- One form posting to a single dispatcher route (e.g. `/comics/:name/character-generate` with `context=1`) that delegates to the existing `onepass` / `tweak` / scene job starters. Keep the old routes working for the CLI and tests.

## Testing Plan
- Action-router tests with the recording Codex launcher (as in `tests/promptReview.test.ts` / `characterTweak.test.ts`):
  - for each of character + no context, character + context, and All + no context, POST the new form → the started job has `onepass`, `tweakImage` or scene flow respectively, carries the prompt text, and the response redirects to the job page;
  - context + empty prompt → 422, and no job is created;
  - an unmeasured measurable character → rejected, and no job is created.
- View test: the stage 5 render contains the checkbox and Generate, and contains no `>Tweak<`, `>Render<` or `>Regenerate<` buttons.

## Verification Plan
- The affected vitest files pass, and `scripts/work_dot_bat/run-checks.sh` passes.
- Manual: generate once with and once without the checkbox for a character. Confirm the review prompt lists the previous image as an input only when checked.
