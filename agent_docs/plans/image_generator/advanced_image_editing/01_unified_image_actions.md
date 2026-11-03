---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Unified image action menu

## Goal
In the browser editor, every image stage (Background, Character, Speech) shows one consistent action menu above the panel image. Its options depend on whether the panel already has an image for that stage. A finished generation stays inside the same panel/stage view, so the user never jumps to a separate "review" screen layout.

## Context
- Parent: [plan.md](plan.md). This subtask builds the menu that later subtasks (02–06) add options to.
- Today `panelView` (`tools/comic/editor/panelView.ts`) renders a separate Generate/Regenerate form per stage. Once a job is held, `jobPanelSection`/`candidateView` (`tools/comic/editor/progressView.ts`) swaps the phase content for a different review layout (Accept/Reject/Tweak).
- Jobs run through `EditorJobs` (`tools/comic/editor/jobs.ts`); held candidates live in `.candidates/<kind>-<panel>`. Keep the POST-then-redirect pattern and the strict CSP (no inline scripts; behavior goes in a served script like `COMPARISON_SCRIPT`).
- "Regenerate Image (discard current)" behaves exactly like "Generate Image": the current image is **not** given to the agent as context.

## Requirements
1. One shared renderer produces the action menu for stages 4, 5 and 6; the duplicated per-stage forms in `panelView.ts` are removed.
2. With no image for the panel/stage, the menu offers **Generate Image**. With an image, it offers **Regenerate Image (discard current)** instead.
3. Options delivered by later subtasks (Choose Reference Image, Preview Sketch, Tweak Image, Edit Region) are added as menu entries once their subtask enables them, never as dead buttons.
4. A running, failed or held (awaiting review) job renders inside the same stage view, with the same heading, image area and Compare pane. Accept/Reject remain available for held candidates.
5. Regenerate's prompt does not reference the existing stage image path.
6. The optional "extra instructions" textarea remains available for Generate/Regenerate.

## Implementation Plan
Extract an `imageActions(state)` renderer used by `panelView` for stages 4–6 and by the embedded job section, so the menu, image slot and review controls share one layout. Model the menu as a list of action descriptors (label, POST target, enabled predicate) so later subtasks append entries rather than editing markup. Leave the approval forms where they are.

## Testing Plan
Through `routeActions`/`routeEditor` with a fake Codex (pattern in `tools/comic/tests/editorReview.test.ts`):
- GET a stage with no image: the HTML contains a "Generate Image" button and no "Regenerate" button. With an image present: "Regenerate Image (discard current)" and no "Generate Image".
- POST regenerate, wait for the held candidate, GET the comic URL: the response is the stage page (phase bar, Compare section, panel sidebar present) with Accept/Reject, not a standalone review page.
- The prompt recorded by the fake Codex for a regenerate does not contain the current `NN_background.png` path.

## Verification Plan
`npm test` (vitest) and `npm run comic:editor:check` pass. Manual: the user starts `npm run comic:editor`, generates then regenerates a background, and confirms the view never leaves the panel/stage layout.
