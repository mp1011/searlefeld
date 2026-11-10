---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# Character Stage: Final Acceptance

## Goal
When every character in the panel is an Approved Character, the user can accept the panel's Character stage; going back to an earlier stage for a character correctly discards its later results.

## Context
- Depends on subtask 04. Out of scope: Speech, Stitch and any other stage; this subtask only makes the Character stage's own acceptance work, using the existing per-panel acceptance mechanism (`readStatus(dir).accepted` as used in `tools/comic/editor/characterScene.ts`).
- Going back from `approved`/`full` to an earlier stage invalidates the dependent renders of that character (and of later characters rendered on top of it).

## Requirements
1. The panel shows each character's stage; an "Accept Characters" action is enabled only when all are `approved`.
2. Accepting marks the panel's Character stage accepted in the status the editor already uses.
3. Sending a character back to an earlier stage removes its later render outputs and revokes panel acceptance.
4. A panel with no characters can be accepted directly.

## Implementation Plan
Pure `canAccept(record)` and invalidation rules in the store; route and view additions.

## Testing Plan
- Unit: `canAccept` is false with any non-approved character, true when all approved, true for no characters.
- Unit: moving a character from `approved` to `positional` clears its full-render output and sets the stage.
- Editor route: accept with an unapproved character returns 400 and status is unchanged; accept with all approved records the stage as accepted; going back afterwards revokes acceptance.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
