---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/plan.md
---

# One-time conversion of existing comic workspaces

## Goal

Open the existing comics in the new workflow while retaining finished strips and recoverable work on partially drawn panels.

## Context

Run after the preceding subtasks. `comic_src/000_nvidia` and `001_human` have legacy final strips. `002_paperclips` has partial backgrounds, measurements and character artwork.

## Requirements

1. Convert all three existing workspaces once. Preserve finished artwork, including final touches present only in a legacy final strip.
2. Recover editable crop, guide and balloon data where available. Retain usable later-stage work when an earlier input is missing. Report gaps per comic.
3. Make interruption and rerun safe, including when a user has edited converted artwork.

## Implementation Plan

Inventory actual artifacts and dimensions rather than relying on old approvals. Stage and validate converted output before publishing it. Exercise conversion on workspace copies before applying it to the originals.

## Testing Plan

Compare decoded pixels of each finished strip before and after conversion. Open the partial strip, select recovered panels and check their editable data and artwork. Interrupt and retry conversion, then rerun after an edit and verify the edit survives.

## Verification Plan

Run `npm test -- tools/comic/tests` and `npm run comic:editor:check` from the repository root. The behavior checks above must pass. Record the conversion outcome and any unrecoverable inputs for each of the three workspaces.

## Outcome

Converter: `npm run comic:convert [-- <comic dir>...]` (`tools/comic/convertWorkspace.ts`; tests in `tests/convertWorkspace.test.ts`). It stages and validates output, publishes atomically per file, and records the hashes it wrote in `conversion.json`, so a rerun refreshes its own files but keeps anything edited or pre-existing. Crop (`NN_background.json`), guide (`NN_measure.json`) and balloon (`panels.json`) data stay in place and are checked and reported. Legacy `comic_full.png` is left untouched.

- **000_nvidia** (opens at Speech): `full_comic.png` is byte-identical to `comic_full.png`; no final touches differ from the lettered panels. Unrecoverable: character guides (no `NN_measure.json`), so `character_measurements.png` is the clean background.
- **001_human** (opens at Speech): `full_comic.png` byte-identical. Unrecoverable: guide for panel 1; guides for panels 2–3 recovered.
- **002_paperclips** (opens at Panel Detail): `all_characters.png` holds panels 1–2 artwork over the clean background. Unrecoverable: composed artwork for panels 3–4 (panel 3 has only a per-character `_onepass.png`), guide for panel 4. Prototype `comic_full_background.png` left as is.
