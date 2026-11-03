# Comic edit skill walkthrough

An independent forward test used `.agents/skills/comic-edit/SKILL.md` with an isolated temporary root and the actual `routeEditor`, `validScene`, `validCharacter`, `fileDigest` and atomic writer. No real comic files were edited. No server, live browser or model generation was run.

## Representative request

“Edit the Character image in panel 1 of 002_paperclips to be blue instead of red.”

The disposable root contained `002_paperclips` and `003_other`, each with two panels, UI character provenance, approved stages 3–6, backgrounds, character scenes, speech layers/composites and a full comic. Real 800×400 PNGs represented the artwork. A mechanical blue PNG substitution stood in for the image generation result; this tests publishing and selection rather than creative image quality.

Following the skill resolved the exact folder, user panel 1 to index 0, and Characters to `00_background_and_character.png`. The replacement was decoded and dimensions checked before atomic publication. Its existing UI record was merged with the new SHA-256 digest, retaining an extra fixture field. Both `validScene` and `validCharacter(..., 'ui-full-scene')` returned true afterward.

Snapshot comparison found exactly two changed files:

- `comic_src/002_paperclips/00_background_and_character.png`
- `comic_src/002_paperclips/00_ui_character.json`

All 24 other files retained identical SHA-256 hashes, including status/approvals, both panels' definitions, panel 2 artwork, speech layers/composites, full comic and the other comic.

A fresh request to `/comics/002_paperclips?panel=1&stage=5` returned HTTP 200 with the selected current-stage image URL referencing `00_background_and_character.png?v=<mtime>`. Fetching that URL through `routeEditor` returned the exact blue PNG bytes; decoded pixel RGB was `[0, 0, 255]`. This verifies route-level refresh and actual updated image bytes. A live browser refresh was not exercised. The expected user handoff is to revisit Speech and then Full Comic Rebuild; those retained images do not incorporate this edit automatically.

## Ambiguous request

For “fix the image” without selected context, the independent evaluator followed the skill by stopping before edits and supplying this clarification:

> Which comic (002_paperclips or 003_other), panel (1 or 2), and stage (Background, Characters, or Speech) should I edit, and what should change?

Before/after snapshots were identical: zero writes. The decision to clarify is this evaluator's behavioral exercise of the skill; the snapshot assertion proves only the absence of file mutations, not automatic natural-language ambiguity detection.

## Execution and correction

Command: `npx tsx .comic-edit-walkthrough.ts` using the installed Node environment. Final run exited 0 and reported `PASS`, two changed files, 24 preserved files, updated blue bytes, and zero ambiguous-request writes. The temporary harness and fixture directory were removed afterward. Initial harness-only failures involved Windows path separator expectations and string escaping; no product code was changed to make the walkthrough pass.

This evaluation also caught an incorrect draft instruction: `status.editorSelection.panel` is one-based for panel stages (3–6), with 0 reserved for Full Comic. The skill was corrected against `initialSelection` and `nextSelection` in `panelEditor.ts` before completion.
