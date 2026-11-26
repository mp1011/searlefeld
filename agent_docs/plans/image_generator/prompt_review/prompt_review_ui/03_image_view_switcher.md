---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Image view switcher: background / measurement / current image

## Goal
Buttons in the image region let the user flip the large image between the panel **background**, the **character measurement** image, and the **current character image** (or the panel image when "All" is selected). Context images no longer have to be stacked below the main image.

## Context
- Depends on `01_docked_character_workspace.md` and `02_current_character_selector.md`.
- Background: `stageImages[4]` for the panel (`NN_background.png`).
- Measurement image: the placement guide `guideImageName(panel, character)` (`tools/comic/measureStore.ts`), shown today under "Placed at … px" in `characterStageView.ts`. With "All", use the panel's measure-silhouette image if one exists (see `characterMeasure.ts` / `measureStore.ts`). Otherwise the button is disabled.
- The CSP forbids inline scripts. Either use query-param links (`view=background|measure|current`) or a small `/assets/*.js` that swaps `img.src`. Prefer the query param so it works without JS and is testable through `routeEditor`.
- The Compare pane's left side (`characterShownImage` / `shownImage` in `panelView.ts`) must follow the image that is actually shown.

## Requirements
1. The image region shows three buttons: Background, Measurement and Current. The one in use is marked `aria-current` (or `aria-pressed`).
2. Each button shows the corresponding image in the same fit-to-screen slot. The image stays `data-zoom`.
3. A button whose image does not exist is disabled.
4. "Current" is the default and follows the Current Character selection (subtask 02).
5. The "Placed at N px tall (pose)" information stays visible somewhere in the image region when measured.

## Implementation Plan
- Resolve the view in `panelView` and pass the chosen URL into the workspace. Keep `view` when changing characters.

## Testing Plan
- Route tests through `routeEditor` with fixture PNGs:
  - `view=background` puts the background asset URL in the image region;
  - `view=measure` with a saved measurement and guide PNG puts the guide URL there;
  - `view=measure` without a guide renders a disabled Measurement button and falls back to Current;
  - the default view shows the character/panel image;
  - the `aria-current` marker sits on the active button;
  - with `full=1`, the comparison's left image matches the image shown.

## Verification Plan
- `cd tools/comic && npx vitest run` for the new/affected tests passes. `scripts/work_dot_bat/run-checks.sh` passes.
- Manual: flip between the three views for a measured character and for "All".
