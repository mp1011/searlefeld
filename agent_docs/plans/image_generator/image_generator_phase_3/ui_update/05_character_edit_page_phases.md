---
status: Ready for Review
subtask_of: plans/image_generator/image_generator_phase_3/ui_update/plan.md
---

# Character Editor: Per-Character Edit Page with Phase Navigation

## Goal
Clicking [Edit <character>] opens a page with a button for each phase of that character's image. Phases not yet reached are grayed out (disabled); the user may click any earlier or current phase to return to it, which shows the UI for that phase and character.

## Context
- Depends on subtask 04 (`character=<slug>` route). Phases correspond to the existing character editor subtasks (pre-render inputs, positional render, placeholder editing, full render, final acceptance); see `characterStageView.ts` and `characterStore.ts` for how a character's current phase is derived.
- The selected phase is carried in the query (`phase=<n>`); default is the character's furthest reached phase.

## Requirements
1. Edit page lists one button per phase in order; phases beyond the character's progress are visibly disabled and not navigable.
2. Clicking a reached phase loads that phase's UI scoped to this character only.
3. Returning to an earlier phase does not discard saved data from later phases.
4. A link returns to the Character main page.

## Implementation Plan
Add a `characterPhaseNav` function computing reached/unreached from the store; render it above the existing per-phase view functions, filtered to the selected character.

## Testing Plan
- Fixture character at phase 3: nav HTML marks phases 1-3 as links and 4+ as disabled spans.
- GET with `phase=1` renders the phase-1 view (observable by its distinguishing form/control) for that character only, while stored phase-3 data is unchanged.
- GET with `phase` beyond progress falls back to the current phase.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
