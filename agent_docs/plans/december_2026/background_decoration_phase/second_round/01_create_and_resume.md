---
status: Ready for Review
subtask_of: plans/december_2026/background_decoration_phase/second_round/plan.md
---

# Create and resume a background set

## Goal

Start a set from the editor home page and pick up where you left off after closing it.

## Context

The new workflow operates on library backgrounds independently of any comic. There is one active draft.

## Requirements

Expose Create Modified Backgrounds on the home page. Support multiple source selections and one set name. Restore the active draft on return.

## Implementation Plan

Reuse the background library selection logic. Persist source identities and the set name as edits are made. Later subtasks extend this draft with generation and review state.

## Testing Plan

Open the page from home, select two distinct views, name the set, close the page, and reopen it in a fresh session. Verify the editor restores the name and both selections. Change the selection and repeat to verify the latest draft opens.

## Verification Plan

Run `npm test` and `npm run comic:editor:check` from the repository root. Both must pass, including the behavior checks above where automated.

## Research and verification

Reused `listLocationImages` and its stable relative identities from the layer
splitter. The standalone route persists a single named selection independently
of comic workspaces, with atomic file replacement. Route tests cover restoring
two selected views, latest edits, clearing selection, and rejecting invalid IDs.
A client-script test exercises automatic saves and their ordering. No heavy
suite or verify/run skill is available in this session; no server was started.
