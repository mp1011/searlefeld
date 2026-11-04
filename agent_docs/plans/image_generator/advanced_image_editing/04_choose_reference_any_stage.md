---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Choose Reference Image at every stage

## Goal
"Choose Reference Image" is in the action menu of every image stage (Background, Character, Speech), both before and after an image exists. The user can pick an image from the reference library to guide that stage's generation.

## Context
- Parent: [plan.md](plan.md). Depends on [01_unified_image_actions.md](01_unified_image_actions.md).
- Today only the Background stage uses a reference: `panel.background.reference` with mode `reference`, which can copy or crop the reference mechanically (`backgroundPlan`, `stages/background_reference.ts`). Reference listing helpers are in `tools/comic/editor/referenceCompare.ts` (`listReferences`, `referenceUrl`). They must stay confined to `agent_docs/comic_notes/reference_images` and never follow symlinks.
- **Assumption (confirm with the user):** at stages 5 and 6 the chosen reference is given to the agent as an extra visual reference in the generation/tweak prompt. It is not copied in as the stage image, because character and speech images are transparent layers. At Background, choosing a reference keeps today's behavior (it sets the panel's background reference).
- The implementer decides where the choice is stored (a panels.json field or per-stage editor state). It must survive a server restart.

## Requirements
1. The menu shows "Choose Reference Image" at stages 4–6, whether or not an image exists.
2. The picker lists only images from the reference library, with previews, and rejects paths outside the reference root.
3. Background: choosing a reference updates the panel's background reference exactly as editing the Reference field in Panel Review does today.
4. Character/Speech: until cleared, the chosen reference is named in every agent prompt for that panel/stage (generate, regenerate, tweak). The user can clear it.
5. The current choice is visible on the stage page and is listed in the Compare pane.

## Implementation Plan
Reuse the reference listing/preview UI from `referenceCompare.ts`. Store the choice, then pass it into the prompt builders for character and speech generation and into the tweak prompt.

## Testing Plan
- GET each of stages 4, 5 and 6, with and without an image: the "Choose Reference Image" control is present.
- POST a choice outside the reference root (for example `../../secret.png`): it is rejected and nothing is stored.
- Choose `location/x.png` at stage 4: the panels.json background reference equals it, and generating uses the mechanical/reference plan as today.
- Choose a character sheet at stage 5 and generate with a fake Codex: the recorded prompt contains that reference path. After a new `EditorJobs` is created (simulating a restart), the choice is still shown. After clearing it, the next prompt omits it.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: pick a reference at the Character stage and confirm it appears on the page and in the prompt log.

## Implementation Notes
- `tools/comic/editor/referenceChoice.ts`: `chooseReference` (POST `/comics/<name>/reference`, empty `reference` clears) accepts only ids from `listReferences`. Stage 4 writes `panels.json` `background.reference` through `commitPanels` (shared with `savePanel`); stages 5/6 persist to `<comic>/stage-references.json` (`"<stage>-<panel>"` keys), so the choice survives a restart.
- `referenceNote` appends a `USER-CHOSEN REFERENCE IMAGE` line (absolute path) to every character/speech agent prompt and tweak prompt; background keeps the existing reference behavior.
- The picker is a dropdown (`<select name="reference">`) with a preview image underneath that updates on change; the menu always shows it, the current choice and Clear. The choice is listed in the Compare pane as "Chosen reference · …".
- Assumption from Context kept: stage 5/6 references are extra visual input only. Tests: `tests/editorChooseReference.test.ts`.
