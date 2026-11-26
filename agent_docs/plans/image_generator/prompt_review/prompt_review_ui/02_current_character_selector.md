---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Current Character selector and Character Layer in the docked controls

## Goal
The user picks the character they are working on from one **Current Character** control in the docked controls bar, which replaces the row of "Edit X" buttons. "All" (the default) means no particular character is selected. The latest image follows the selection: with "All" it shows the whole panel image, and with a named character it shows that character's latest image. The **Character Layer** control next to it sets the selected character's layer order.

## Context
- Depends on `01_docked_character_workspace.md`.
- Today, `characterMainView()` emits one `Edit <name>` link per character to `?panel=N&stage=5&character=<slug>`. The per-character page is `characterStageView()` with `only` set. `findCharacterIndex`/`characterSlug` in `characterMain.ts` already map slugs.
- The character's image is chosen by `renderImageName()` in `characterStageView.ts`: the overlay when extracted, else the one-pass image. `characterShownImage()` feeds the Compare pane's left side and must keep working.
- Today the layer order is only saved as part of `/character-render` (`saveLayerOrder` in `characterStore.ts`). Valid orders come from `validLayerOrders()`, and labels come from `layerOrderNames()`. The select only appears when there is more than one valid order.
- The phase nav (`characterPhaseNav`: Render / Accepted) and the per-character status label must stay reachable. Showing them next to the selector when a character is selected is enough.
- Without inline scripts, a plain `<form method="get">` select with a submit button (or a small `/assets/*.js` auto-submit) is acceptable.

## Requirements
1. The docked controls contain a Current Character control with options "All" plus one per panel character. The current `?character=` value is preselected, or "All" when it is absent or invalid.
2. Choosing an option navigates to the same panel/stage with `character=<slug>`, or with no `character` for "All".
3. There are no `Edit <name>` buttons anywhere on stage 5.
4. With "All", the image region shows the panel image (`stageImages[5]`). With a character selected, it shows that character's latest image (overlay or one-pass), or a placeholder when none exists.
5. A Character Layer control appears only when a character is selected and more than one layer order is valid. Changing it saves the layer order for that character without starting a render, then returns to the same view.
6. The Compare pane's "Show comparison" left side still uses the shown image.

## Implementation Plan
- Add a selector renderer in `characterMain.ts`, and have `panelView` place it in the controls region.
- Add a small POST route (e.g. `/comics/:name/character-layer`, routed with the other `character-*` steps in `actions.ts`) that calls `saveLayerOrder` and redirects back. Keep `layerOrder` support on `/character-render` for compatibility.
- Remove the per-character `<fieldset>` stacking. With a character selected, the workspace shows that character's image in the image region rather than a separate page body.

## Testing Plan
- `characterMainPage.test.ts`: the selector renders "All" plus each character, preselects by slug, and the output contains no `>Edit ` text.
- Route-level tests through `routeEditor` with a fixture that has one-pass/overlay PNGs:
  - `?character=<slug>` puts that character's image URL in the image region;
  - no `character` puts the panel image there;
  - an unknown slug falls back to "All".
- Action test: POST to the layer route with a valid order changes `layerOrder` in `NN_character.json` (read back from disk) and redirects to the same character view. An invalid order returns 422 and leaves the record unchanged. No job is started (the job store is empty).

## Verification Plan
- `cd tools/comic && npx vitest run tests/characterMainPage.test.ts tests/editorCharacter.test.ts tests/editorLayout.test.ts` passes.
- `scripts/work_dot_bat/run-checks.sh` passes.
- Manual: switch between All and each character. The image changes, the layer select appears only for characters, and a changed layer persists after a refresh.
