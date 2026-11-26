---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Template-based prompts for initial character renders

## Goal
When a user starts an initial character render, the review page shows a full prompt laid out like `template.md`: an opening line that states precedence, then Panel, Characters, Composition, General Instructions, User Instruction and Output. Image inputs are listed separately as `attach` and `available` groups, each with a role and a preview. The user edits the whole prompt in one textarea and submits it as before.

## Context
Parent: `plan.md` (see Decisions); template: `template.md`. Today `prepareOnepass` (`tools/comic/editor/characterOnepass.ts`) builds a prose instruction string. `prepareCharacterPrompt` (`editor/characterPromptReview.ts`) adds a "read 03_image_gen.md" preamble and the generation rules, and `preparationPrompt` (`editor/promptReview.ts`) asks the agent to write `{prompt, inputs, options, destination, unresolved}`. The review gate (`assertPromptCurrent`, revisions, digests) and `promptReviewView` already exist and must keep working. This subtask builds the shared renderer that subtasks 03–06 reuse.

## Requirements
1. Add a shared, typed image request: template fields plus structured inputs (`attach[]` with path, role and digest; `available[]` with panel images; `unresolved`; `options`; `destination`). Add a renderer that produces the full prompt text from it, leaving out sections that don't apply to the operation.
2. The code fills every section from `panels.json`, `character_references.ts`, the measured placement, front layers and job settings. The rendered prompt states the precedence: general rules < panels.json < the user's instruction.
3. Preparation always runs, and the review always shows the full rendered prompt. The preparation agent may only write the User Instruction restatement (resolving references such as "Panel 1"), add `unresolved` questions, and move an image from `available` to `attach` when the request needs it. It must not rewrite the other sections.
4. Image paths no longer appear in the prompt text. The review page lists `attach` inputs with previews and roles, and lists `available` panel images separately.
5. The review keeps one textarea for the whole prompt. User edits are passed through exactly to the generation run.
6. The generation run gets the reviewed prompt, attaches every `attach` image, and is told to open an `available` image only if it needs one. If it needs one that wasn't attached, it stops and reports so the request can be reviewed again; it does not add the image itself.
7. Initial character renders (`onepass` without a tweak) use this path. Other flows keep their current behaviour until their subtask switches them over.
8. The template no longer refers to `03_image_gen.md`. The General Instructions are the comic's generation rules plus the template's standing rules. Subtask 01 may add more later.

## Implementation Plan
Put the request type and renderer next to `promptReview.ts`, or split them into a new module if that file would grow too large. Map `OnepassPlan` fields onto the template, and change `preparationPrompt` and `generationPrompt` to the new contract. Keep `reviewContents` and revision binding, extended to cover `available`.

## Testing Plan
- Preparing an initial render with a fake Codex shows a review page whose prompt contains the panel description, each character's action, mood and look from `panels.json`, the placement box and the precedence line. It contains no image paths and no instruction to read `03_image_gen.md`.
- The review page lists the scene, the identity sheets, the placement guide and the front layers under `attach`, and lists the finished panel images under `available`.
- After a user edits the textarea and submits, the generation run receives exactly the edited prompt and the `attach` list.
- If the fake preparation agent rewrites a code-filled section, preparation is rejected (or the change is discarded) and the user sees an error.
- Cancelling makes no generation call. A stale revision is refused, as today.

## Verification Plan
`npm test` passes for the comic tool tests. Run the editor, start an initial render for 002_paperclips panel 2 (max), and check the review page against `template.md`.
