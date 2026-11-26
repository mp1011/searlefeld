---
name: comic-edit
description: Make advanced edits to local Searlefeld comic panel data or artwork by comic, panel number, and stage, alongside the local Image Creator editor.
---

# Comic edit

Work in this separate interactive Codex session. The local editor never launches this session. Read `agent_docs/deep_dives/local_comic_editor.md` for the implemented browser contracts; do not start a server.

## Resolve the request before writing

Resolve comics under the repository's `comic_src/` (singular, not `comics_src`). Match an exact folder name first, then inspect titles in `panels.json` if needed. Do not create a comic to compensate for a missing match. Read the selected comic's `panels.json`, `status.json`, and any `editor-job.json`; do not edit it while a generation job is running.

User panel numbers are one-based: panel 1 is `panels[0]`, artifact prefix `00`, and acceptance index 0. Check the panel exists. Browser query `panel=1` is one-based; `status.editorSelection.panel` is also one-based for stages 3–6 (0 selects Full Comic at stage 7). Resolve the requested stage independently of the comic's current progress or newest thumbnail.

For example, “Edit the Character image in panel 1 of 002_paperclips” selects `comic_src/002_paperclips/00_background_and_character.png`, not panel 2, or the speech composite. Load that image and the first panel definition. If the actual change is not specified, ask what to change before editing.

Ask for clarification before mutations only when the target or desired change remains ambiguous: e.g. “fix the image” with multiple comics/panels/stages and no selected context. Offer the concrete matching choices. Do not infer a missing panel from `status.stage`, or treat a missing artifact as authorization to regenerate unrelated stages.

## Artifact map

Replace `NN` with the zero-padded zero-based index.

| User stage | Stage | Artifact |
| --- | --- | --- |
| Panel Review / description / dialogue | 3 | `panels.json`, selected `panels[index]` |
| Background | 4 | `NN_background.png` |
| Characters / background plus characters | 5 | `NN_background_and_character.png` |
| Speech / finished panel | 6 | `NN_speech.png` transparent balloons; `NN_background_character_speech.png` composite |
| Full Comic | 7 | `comic_full.png` |

Inspect the requested existing image before editing. Before generating/editing raster artwork, read `agent_docs/03_image_gen.md` and apply the available imagegen skill. Load the actual target, background/scene guide, relevant saved panel description, and the canonical location/cast references that guide the requested change. Reference files live under `agent_docs/comic_notes/reference_images/`; `stages/character_references.ts` maps cast sheets. Follow the image guide's current turnaround, expression, scale, and location requirements. Preserve dimensions from `panelPixelSize` in `tools/comic/stages/background.ts`, composition, and details outside the requested change. Use a temporary output, inspect/decode it and check dimensions before replacing the intended artifact atomically. Recheck original inputs before publication to avoid overwriting concurrent changes.

## Image changes go through application review

Do not generate or edit raster artwork in this session. Resolve everything above (target, references, scale, preservation), then write `<comic>/modify-request.json`: `{"target": "<existing PNG directly in the comic folder>", "prompt": "<complete final image-tool prompt>", "inputs": [{"path": "<absolute path>", "role": "edit target / identity reference / ..."}], "options": {}}`, list every image in order including the edit target, and stop. Tell the user to run `npm run comic`, choose Modify Finished Comic for that comic, review the request in the browser (`/cli-review/<comic>/modify-00`, start `npm run comic:editor` themselves) and submit it in the terminal. The application generates only the submitted request, publishes over the target after validation, keeps `<name>.prev.png`, and does not rebuild or re-approve downstream stages. Text-only edits (panels.json) are unchanged.

## Publish into the correct workflow

**Browser MVP characters:** `NN_ui_character.json` identifies `mode: "ui-full-scene"`. The published stage-5 artifact is a complete scene, without mask review. After a successful intentional edit to that scene, atomically update its record to `{ "mode": "ui-full-scene", "digest": "<SHA-256 of the published PNG bytes>" }`, preserving unrelated record fields if present. Use `fileDigest` and `writeFileAtomic` from `tools/comic/fsutil.ts`; `validScene` in `uiCharacter.ts` checks this binding. This records provenance, not approval. Do not invent acceptance. Do not silently convert a CLI comic to this workflow when provenance is missing; inspect the actual records and clarify the intended workflow if unclear. No-character panels use the background unchanged.

**CLI characters:** The CLI stage keeps `NN_character.png` (keyed layer), optional `NN_foreground_mask.png` and the script-composited `NN_background_and_character.png`. Do not run destructive CLI revisit/invalidation as a shortcut for browser edits.

**Speech:** Edit balloons separately using the character scene as guide. Reuse `speechPrompt`, `speechTweakPrompt`, and dialogue ordering from `tools/comic/stages/speech.ts`. Key-color generated layers use pure magenta; `keyAndComposite` from `stages/layers.ts` converts the layer to transparency and composites it over the unchanged character scene. Already transparent layers use `composite`. Publish both `NN_speech.png` and `NN_background_character_speech.png` after validation. A balloon edit must not redraw the cast/background. Silent panels use a transparent layer. Dialogue changes belong in the saved panel definition as well when the user requests a text change, so later regeneration retains it.

**Panel data:** Prefer the website forms for ordinary edits. For requested direct changes, read fresh JSON, merge only the intended fields, preserve unknown fields/source/style/other panels, validate with `loadPanels`, `validateLayout` and `validateReferences` in `tools/comic/panels.ts`, and atomically save. Check for concurrent modification before replacement. An already open browser form will correctly conflict; reopen it rather than forcing a stale save. Adding/reordering panels requires explicit scope and reconciliation of index-named artifacts; never perform it as an incidental edit.

## State and downstream preservation

Keep `status.json` unchanged for ordinary edits: `accepted['3'..'6']` contains zero-based panel indexes; `completed`, `stage` and `editorSelection` persist progress and resume position. Generation/editing does not imply approval. Preserve other panels, later images, approvals and `comic_full.png`; never automatically invalidate/delete/rebuild downstream work. Avoid CLI terminal stage handlers/revisit helpers because their invalidation semantics differ. Preserve job records; the editor's lock does not coordinate this external session.

Report the exact comic, user panel number, stage and files changed. Tell the user what remains stale: panel definitions/background edits may require Characters then Speech; character edits require Speech; any finished-panel change requires Full Comic Rebuild. Retained approvals do not mean retained artwork has incorporated the edit. The user chooses when to regenerate/reapprove these stages.

Have the user refresh/reopen the selected stage in their running editor, e.g. `/comics/002_paperclips?panel=1&stage=5`. The editor rereads disk data, versions stage image URLs by modification time, and serves image bytes without caching. An old speech/full-comic view intentionally continues to show its preserved downstream artifact until revisited. Do not start a server or approve real work merely to verify an edit.

