---
status: Ready for Review
subtask_of: plans/image_generator/prompt_review/prompt_review_ui/plan.md
---

# Hamburger actions menu

## Goal
A hamburger (☰) button in the docked controls opens a menu with the panel-level actions:
- **Measure Characters**
- **Extract Current Character**
- **Accept Character** (when a character is selected) or **Accept Panel** (when "All" is selected)

The controls bar then only shows the hamburger, Current Character and Character Layer.

## Context
- Depends on `02_current_character_selector.md`.
- The actions that exist today:
  - Measure: a link to `measureHref()` (`characterMeasure.ts`), plus "Measured <time>" state.
  - Extract: `POST /character-extract` (`panel`, `character`), shown only when the character has an image.
  - Accept Character Image: `POST /character-image-accept`.
  - Back to Render: `POST /character-back` (Accepted phase).
  - Reposition Character: `GET /character-reposition`, only when extracted.
  - Accept Character Image (panel composite): `POST /character-panel-image-accept`.
  - Approve Panel Character: `POST /approve` with stage 5, which requires the background to be approved and an image to exist.
  - Accept Characters: `POST /character-accept`.
- The parent says "without sacrificing any functionality". Reposition, Back to Render and the extra panel-level accept actions must therefore stay reachable. Put them in the same menu under the matching selection. Decide whether "Accept Panel" should combine panel-image accept and stage approval, or list both. Record the decision in a Research section.
- A native `popover="auto"` opened by an Actions button needs no JS and satisfies the CSP. Each item stays a POST `<form>` or a link.

## Requirements
1. The docked controls show a hamburger toggle with an accessible name (e.g. `aria-label="Actions"`). The menu is closed by default.
2. Measure Characters is always present and links to the measure page. The measured/not-measured state is visible in the menu.
3. Extract Current Character appears only when a character is selected. It is disabled when that character has no image.
4. With a character selected, Accept Character posts `/character-image-accept` for that character. With "All", Accept Panel posts the panel acceptance/approval. It is disabled while the background is not approved or there is no image, as today.
5. Reposition Character (when extracted) and Back to Render (when accepted) are menu items for the selected character.
6. No action buttons outside the menu, other than Current Character and Character Layer, remain in the controls bar.

## Research
Decision: "Accept Panel" (All) posts `/approve` stage 5 (as the old Approve Panel Character). The panel-image accept and Accept Characters stay as separate items beneath it, so nothing is lost. With a character selected, Approve Panel Character is kept as a last item. Accept Character becomes Back to Render once accepted; Reposition shows when extracted. Routes are unchanged; existing acceptance tests cover on-disk effects.

UI revision: use a conventional floating menu with a labelled hamburger Actions button, compact full-width text rows, secondary measurement status, a divider before panel approval, and hover/focus/disabled states. A native auto popover provides outside-click and Escape dismissal and renders in the browser top layer, escaping the dock's scrolling/clipping. CSS anchor positioning opens it above the button with viewport flip fallbacks. Keep native link/button keyboard semantics rather than declaring an ARIA menu that would require custom arrow-key handling.

## Implementation Plan
- Build the menu in `characterMain.ts` from the selection state, and have `panelView` place it in the controls region.

## Testing Plan
- View tests (`characterMainPage.test.ts`): with "All", the menu contains Measure and Accept Panel (with its action URL) and no Extract. With a character selected, it contains Measure, Extract (`/character-extract` with the hidden character index) and Accept Character (`/character-image-accept`). The disabled states match image and background approval.
- Route test: POST each menu form's action/fields through the action router with a real fixture. It produces the same on-disk effect as the old buttons (for example, `approvedImage` recorded after Accept Character, and `status.json` stage 5 acceptance after Accept Panel).

## Verification Plan
- The affected vitest files pass, and `scripts/work_dot_bat/run-checks.sh` passes.
- Manual: open ☰, run Measure, Extract and Accept for one character, then Accept Panel with "All".

## UI revision verification
- Replaced the closed-details test with a rendered-output regression for the button/popover association; confirmed it failed before implementation and passed afterward.
- Focused view/layout/acceptance tests: 28 passed. Editor TypeScript check passed.
- Headless Chrome rendered the actual stylesheet and menu in a docked workspace fixture: the open menu was aligned above its trigger, inside the viewport, with equal-width action rows. Inspected the screenshot for layout and clipping.
- `scripts/work_dot_bat/run-checks.sh --no-tighten` passed: 526 tooling tests and 75 website tests, plus mechanical and Astro checks. The initial sandbox run failed two CLI tests because `os.userInfo()` was unavailable; an unsandboxed rerun passed.
