---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_layer_splitter/plan.md
---

# View, Rename/Reorder and Delete Layers

## Goal
On the splitter page, the user sees all extracted layers for the selected source image, can rename them or change their order, and can delete them.

## Context
Depends on subtask 02 (layer files and JSON in `location_layers`). POSTs are same-origin form-encoded; no inline scripts.

## Requirements
1. Selecting a source image lists its layers (thumbnail, name, order) and shows each region outlined over the source image.
2. The user can edit a layer's name and integer order; changes persist in the JSON (name uniqueness enforced).
3. The user can delete a layer; both PNG and JSON are removed, after a confirmation.
4. Sources with no layers show an empty-state message.

## Implementation Plan
Layer store module (list/update/delete) shared with 02; view additions and two POST routes.

## Testing Plan
- Store: with temp fixtures, list returns layers for the right source only; update changes JSON name/order and rejects duplicate name or non-integer order; delete removes both files.
- Route tests: page HTML for a source with two layers shows both names/orders; POST update then GET reflects change; POST delete then GET omits it.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
