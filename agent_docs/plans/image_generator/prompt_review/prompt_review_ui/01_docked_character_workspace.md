---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Docked character workspace layout

## Goal
On the Character Generation phase, the middle pane fills the window height and the page itself never scrolls. The latest image fills the free space and scales to fit. The controls are docked at the bottom and always visible, with the prompt area directly above them. The Panels sidebar (left) and the Compare pane (right) stay as they are.

## Context
- Parent: `plan.md` (this folder). This subtask builds the shell that subtasks 02–05 fill in. It covers stage 5 only. Stages 4 and 6 keep their current layout.
- Today, stage 5 renders through `panelView()` (`tools/comic/editor/panelView.ts`). `.stage-view` holds `.stage-art` followed by `.stage-controls`. The art comes from `characterMainView()` (`characterMain.ts`), or from `characterStageView()` (`characterStageView.ts`) when `?character=<slug>` is set. That second path is a separate scrolling page with stacked `<fieldset>` forms.
- All CSS lives in `STYLE` in `tools/comic/editor/views.ts`. `img[data-zoom]` is capped at `calc(100vh - 190px)`. The CSP forbids inline scripts, so any JS must be served as an `/assets/*.js` constant, like `SPINNER_SCRIPT` and `COMPARISON_SCRIPT`.
- Read `agent_docs/deep_dives/local_comic_editor.md` § "Editor layout and zoomable images" before changing layout.
- The `.hint` paragraph and the phase bar must not push the docked controls off-screen.

## Requirements
1. On stage 5 (main view and the per-character view), the page document does not scroll vertically at common desktop sizes (≥ 1100px wide, ≥ 700px tall).
2. The middle pane has three regions, top to bottom:
   - an image region that takes the remaining height, showing the image scaled to fit (no cropping, no scrollbars);
   - a prompt region (placeholder container; subtask 05 fills it);
   - a bottom-docked controls region.
3. The existing stage 5 controls (Edit links, Accept, Approve, Measure) move into the docked controls region for now. Subtasks 02 and 04 replace them.
4. The Compare pane and the full-size zoom viewer keep working.
5. Under 1100px wide (where Compare drops below), the layout may fall back to normal scrolling.

## Implementation Plan
- Give stage 5 its own container class (e.g. `.character-workspace`). Make it a flex column sized to the viewport minus the header and phase bar. Use `min-height:0` on the image region so the image can shrink.
- Render the image region, the prompt region and the controls region in that DOM order, with stable hooks (`data-region="image|prompt|controls"`) so later subtasks and tests can target them.
- Keep changes confined to stage 5 markup and new CSS selectors.

## Testing Plan
- Extend `tools/comic/tests/editorLayout.test.ts` (it renders through `routeEditor` with a real PNG fixture). For `?panel=1&stage=5` and `?panel=1&stage=5&character=<slug>`:
  - the response contains the workspace container;
  - the image, prompt and controls regions appear in that order;
  - the stage artwork `<img>` is inside the image region and is still `data-zoom`;
  - the Approve form is inside the controls region.
- Stage 4 and stage 6 renders do not contain the workspace container (regression).

## Verification Plan
- `cd tools/comic && npx vitest run tests/editorLayout.test.ts tests/characterMainPage.test.ts`. These must pass.
- `scripts/work_dot_bat/run-checks.sh` passes.
- Manual (user-run editor): open a stage-5 panel at 1440×900. The page has no vertical scrollbar, the image fits, and the controls sit at the bottom edge.
