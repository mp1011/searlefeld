---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Prompt Review layout (docked, tabbed)

## Goal
When a character-stage prompt is ready for review, the middle pane switches to a review layout that does not scroll. The image is at the top. Below it are tabs for **Full Prompt** (its own scrolling panel, with a Copy to clipboard button) and **Reference Images**. A docked bar at the bottom holds **Refresh Prompt** (the renamed "Save review edits / refresh inputs") and **Generate Image**. The sidebar and the Compare pane remain.

## Context
- Depends on `01_docked_character_workspace.md`. It is reached from `05_unified_prompt_panel.md`.
- Today, `promptReviewView()` (`tools/comic/editor/promptReview.ts`) renders one long form: a 24-row prompt textarea, input path/role rows with previews, available images, generation options JSON, unresolved references, "Save review edits / refresh inputs", "Generate reviewed image" (disabled while unresolved/missing) and "Cancel generation". It is shown inside the editor through `jobPanelSection` (`progressView.ts`) at `GET /jobs/:id`. Routes: `POST /jobs/:id/prompt/{save,submit,cancel}`.
- `promptReviewView` is shared with other flows: background, sketch, candidate, layer extraction and CLI. Only the character-stage (stage 5) review gets the new layout. Leave the others unchanged, or have them opt in.
- Nothing may be lost: options JSON, unresolved references, the output path, Cancel generation and the disabled-while-unresolved rule must stay reachable. For example, options and unresolved can go in the Full Prompt tab under the prompt, and Cancel in the docked bar.
- Top image: before generation, show the previous image (the character's current image or the panel image). Subtask 07 adds the toggle to the generated image.
- Tabs and copy-to-clipboard need JS. Serve it as an `/assets/*.js` constant (the CSP forbids inline scripts). The tabs must degrade to both sections visible without JS. Copy uses `navigator.clipboard.writeText` on the textarea's current value.

## Requirements
1. A stage 5 review renders top image → tab strip (Full Prompt, Reference Images) → docked bar, and the page does not scroll.
2. The Full Prompt tab holds the editable prompt in an independently scrolling area and a Copy to clipboard button.
3. The Reference Images tab holds the ordered inputs (path, role and preview, with missing-file errors) and the available images.
4. The docked bar has Refresh Prompt (posts `/prompt/save`), Generate Image (posts `/prompt/submit`, disabled under the same conditions as today) and Cancel.
5. All fields still submit together. Editing the prompt and then pressing Refresh saves it, with identical payload semantics to today.
6. Reviews for other stages and flows render as before.

## Implementation Plan
- Add a layout option to `promptReviewView` (or a stage 5 wrapper) that arranges the same fields into regions. Use the HTML `form` attribute so the buttons in the docked bar submit the form that holds both tab panels.
- Add `PROMPT_REVIEW_SCRIPT` for tabs and copy. Register it in `app.ts` next to the other asset scripts.

## Testing Plan
- `tests/promptReview.test.ts` (real action router, recording Codex, real PNGs):
  - a stage 5 review page contains the tab panels and docked bar in order, and the "Refresh Prompt" and "Generate Image" labels;
  - it contains no "Save review edits" label;
  - POSTing the form fields as rendered to `/prompt/save` yields the same saved request as before (prompt, inputs, options, unresolved), and `/prompt/submit` launches generation exactly once;
  - Generate is disabled when unresolved references exist;
  - a background-stage review still renders the old layout.
- Script behavior (tab switching, copy): if it can't be tested through the router, extract the pure logic (e.g. tab state from a hash) into a testable function. Otherwise follow `agent_docs/instructions/testability_escalation.md`.

## Verification Plan
- `cd tools/comic && npx vitest run tests/promptReview.test.ts` passes, and `scripts/work_dot_bat/run-checks.sh` passes.
- Manual: prepare a character prompt. Switch tabs, copy the prompt into a text editor, edit, Refresh, and Generate. The page never scrolls.
