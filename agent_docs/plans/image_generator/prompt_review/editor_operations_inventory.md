---
status: Done
subtask_of: plans/image_generator/prompt_review/plan.md
---

# Editor image operation inventory

Initially inspected 2026-11-21; reconciled with the working tree and passing tests on 2026-11-22. The table classifies routes and identifies coverage ownership. Implementation records below provide the verification evidence for 03a–03d; table entries alone are not evidence of tested behavior.

| Active entry point | Boundary / classification | Owner | Behavior coverage to add or extend |
| --- | --- | --- | --- |
| `POST /comics/:name/tweak`, character or speech generator | `EditorJobs.tweakImage` → `runTweak` / `speechTweak`; image generation, including keyed speech guide | 03a | `editorTweakExisting.test.ts`: exact submitted prompt and prepared guide bytes; cancel and stale inputs |
| `POST /comics/:name/region`, character generator | `runTweak` → `regionEditPrompt`; image generation followed by mechanical region compositing | 03a | `editorRegionEdit.test.ts`: prepared input dimensions/bytes, preservation, renewed review |
| `POST /jobs/:id/tweak`, `/seams`, applicable `/retry` | `runTweak` / `runSeams`; each correction is a separate image request | 03a | Region/tweak tests: changed retry and seam request cannot reuse earlier submission |
| `POST /comics/:name/sketch`, stages 5/6, scope stage/all | `generate` → `stageSketchPrompt` / `sketchPrompt`; image generation | 03b | `editorPreviewSketch.test.ts`: each stage/scope through real action router |
| `POST /comics/:name/preview-sketch` | `generate`, preview stitch loop; one image call per panel, then mechanical stitch | 03b | `editorFullSketch.test.ts`: independently reviewed panel calls and partial cancel/failure |
| `POST /comics/:name/character` | `stageCharacterScene`; image generation for cast, mechanical copy for no cast | 03b | `editorCharacter.test.ts`: cast review gate and no-cast zero image runs |
| `POST /layer-splitter`, nonblank extraction text | `LayerJobs.start` → `extractLayer`; each corrective request returns to review | 03c | `layerReview.test.ts`: real routes, each corrective attempt reviewed before execution |
| `POST /layer-splitter`, blank extraction text | `extractLiteralLayer`; mechanical transparent rectangle | 03c | Literal extraction has no preparation or generation run and no review gate |
| `POST /character-sizes/generate`, `GET /character-sizes/jobs/<id>`, `POST /character-sizes/jobs/<id>/prompt/{save,submit,cancel}` | `CharacterSizeJobs.start` prepares (no generation) → review → `submit` → generation, then mechanical threshold/trim (`publishSilhouette`) | 03d (implemented) | `characterSizesReview.test.ts`: standing+sitting prepare-only, edited prompt/inputs reach launcher unchanged, sidecar from submitted values, duplicate/stale/changed-form submit, replaced/missing turnaround, changed config, cancel and failure preserve published files, GET refresh, restart, fresh review per regenerate |
| `POST /comics/:name/reference`, stages 5/6 | `cropPrompt` returns crop coordinates; `cropAndResize` produces image mechanically | 03b | `editorChooseReference.test.ts`: text-only crop selection stays outside image review |
| Background crop/blur/layer compositing; stage-4 background/tweak/region/sketch/reference requests | Mechanical rendering or explicitly rejected route | 03a–03c regression checks | `backgroundCrop.test.ts`, `editorImageActions.test.ts`: no new image review or generation |
| `POST /comics/:name/speech`, `/speech-positions`, `/suggest-positions` | Code-drawn bubbles/composites; suggestion agent returns JSON only | 03b | Existing speech and suggestion tests: zero image-generation runs and no image review |
| `POST /comics/:name/stitch`, also final speech approval | Mechanical assembly; sketch-style assembly explicitly unavailable in browser | 03b | `editorStitch.test.ts`: no review gate; unsupported sketch assembly remains rejected |
| Layer metadata update/delete, character reposition/measurement, floor measurement/estimate | Mechanical or text-only JSON estimate | 03c/03d regression checks | Existing layer/size/measurement tests: no new image review |

Initial per-character renders belong to subtask 01; character-specific tweaks/extraction belong to 02. CLI `colorizeSketches`, interactive final-comic tweaks and other CLI-only generation belong to 04. Do not enable currently unsupported browser operations to expand this inventory.

## Scope and sequencing

This exceeds one engineer day: candidate edits and seam compositing, sequential multi-panel requests, and two independent in-memory project job systems need different publication and recovery checks. Execute 03a, 03b, 03c, then 03d. Each child owns its integration and observable tests; there is no separate testing-only child. Existing Codex and shared review helpers remain the common boundary. Project jobs may expire safely on restart or persist a non-executing review; neither may auto-submit.

Completion requires recording actual passing commands and behavior coverage per row here. Source inspection establishes classification only. The initial breakdown made no implementation changes; the records below document subsequent implementation and verification.


## 03a implementation record (2026-11-22)

Implemented: `POST /comics/:name/tweak` (character candidate and speech), `POST /comics/:name/region`, `POST /jobs/:id/tweak` retries and `POST /jobs/:id/seams` now return an `awaiting_prompt_review` job (`flow`: `candidate` | `speech` | `region` | `seams`) and start no generation run until `/jobs/:id/prompt/submit`. Preparation/finishing code: `editor/candidateReview.ts`; lifecycle wiring: `editor/jobs.ts`, `editor/characterPromptReview.ts`; review page shows pixel dimensions (`promptReview.ts`).

Behavior coverage: `editorCandidateReview.test.ts` (real routes, recording launcher: zero generation on preparation, preview bytes/dimensions, exact edited prompt and ordered inputs, cancel unchanged, duplicate/stale/changed-input rejection, restart without auto-submit and missing inputs, separate seam/retry reviews, failed generation, keyed speech guide); `editorRegionEdit.test.ts` and `editorFixSeams.test.ts` updated to the review sequence; `editorTweakExisting.test.ts`, `editorImageActions.test.ts` unchanged and passing (mechanical/unsupported routes stay ungated).

Verification run: `npx vitest run tools/comic/tests` (67 files, 446 tests passed) and `npm run comic:editor:check` (clean). These establish application sequencing and launcher payloads, not interception of internal image-tool calls.

## 03b implementation record (2026-11-22)

Implemented: cast-bearing `POST /comics/:name/character`, `POST /comics/:name/sketch` (stages 5/6, scope stage/all) and `POST /comics/:name/preview-sketch` return an `awaiting_prompt_review` job (`flow`: `scene` | `sketch` | `preview`) and start no generation run until `/jobs/:id/prompt/submit`. Preview sketches review and submit each panel separately (`Job.previewStep`); results stay in `.candidates/preview-sketch/` and publish with the stitched preview only after the last panel. Code: `editor/sketchReview.ts`, `editor/characterPromptReview.ts`, `editor/jobs.ts`.

Behavior coverage: `editorFullSketch.test.ts` (per-panel review/submission, exact edited prompt, zero generation on preparation, stale/duplicate rejection, changed source, cancel/failure preserve published preview files, restart without auto-submit); `editorPreviewSketch.test.ts` (all four stage/scope routes via real handler, exact edited prompt and destination, cancel leaves stage image unchanged, restart); `editorPreviousImage.test.ts` updated to the review sequence; `editorCharacter.test.ts`, `editorChooseReference.test.ts`, `editorStitch.test.ts`, `sketch.test.ts`, `stitch.test.ts` pass unchanged (no-cast copies, reference crops, ordinary stitching stay ungated/rejected as before). Not covered: replaced/missing temporary-input cases for sketch flows (sketch inputs are library reference sheets and panel metadata; changed panel metadata is covered).

Verification run: `npx vitest run tools/comic/tests` and `npm run comic:editor:check` (67 files, 454 tests passed; type check clean). These establish application sequencing and launcher payloads, not interception of internal image-tool calls.

## 03c implementation record (2026-11-22)

Implemented: `POST /layer-splitter` with nonblank text prepares a request (`LayerJobs`, `awaiting_prompt_review`) and starts no generation until `/layer-splitter/jobs/:id/prompt/submit`; `/save` and `/cancel` complete the lifecycle. Failed checks prepare a corrective request for a new review (the automatic three-attempt loop is gone). Blank text uses `extractLiteralLayer`, with no preparation, review or generation. Jobs are in memory; a restart expires a pending review and never submits. Code: `editor/layerJobs.ts`, `editor/layerExtract.ts`, `editor/actions.ts`.

Behavior coverage: `layerReview.test.ts` (real routes, recording launcher: zero generation on preparation, rendered review with preview/dimensions, exact edited prompt and ordered inputs submitted, cancel leaves nothing saved, duplicate/stale submit, changed source, name taken, GET refresh, reconstructed manager after restart, corrective request needs its own review, blank text mechanical, one extraction at a time); `layerExtract.test.ts` updated for literal extraction. Not covered: replaced or missing temporary inputs (layer requests use only the reference-library source, no temporary inputs).

Verification run: `npx vitest run tools/comic/tests` (68 files, 460 tests passed) and `npm run comic:editor:check` (clean). These establish application sequencing and launcher payloads, not interception of internal image-tool calls.

## 03d implementation record (2026-11-22)

Implemented: `POST /character-sizes/generate` prepares standing or sitting silhouettes without generation and returns a project job in `awaiting_prompt_review`. `GET /character-sizes/jobs/:id` renders the review; `POST /character-sizes/jobs/:id/prompt/save`, `/submit` and `/cancel` manage edits, explicit execution and cancellation. Thresholding/trimming remains mechanical, and published provenance uses the submitted prompt and ordered inputs. Jobs are in memory; restart expires pending reviews without execution. Code: `editor/characterSizes.ts`, `editor/actions.ts`.

Behavior coverage: `characterSizesReview.test.ts` (10 tests through real routes with a recording launcher: standing preparation, sitting submission, editable review and preview dimensions, exact edited prompt and ordered inputs, submitted-value sidecar, changed-form re-review, duplicate/stale rejection, cancel/failure preserve published files, replaced/missing turnaround, changed size configuration, GET refresh, reconstructed manager after restart, fresh review per regenerate and concurrent-job rejection). `characterSizes.test.ts` and the existing measurement tests cover mechanical sizing/measurement behavior. These requests use library turnarounds rather than temporary input files; missing and replaced reviewed source inputs are covered.

## Inventory reconciliation verification (2026-11-22)

Ran `npx vitest run tools/comic/tests`: **71 files, 482 tests passed**. Ran `npm run comic:editor:check`: **passed**. This includes the 03a–03d lifecycle suites and the mechanical/text-only regression suites named above. Tests establish application sequencing and launcher payloads, not interception of internal image-tool calls. No live generation or server startup was used.

This invocation reconciled documentation only: added the missing 03d record and corrected obsolete pending-coverage and automatic-layer-retry descriptions. Existing implementation and unrelated working changes were preserved. The sketch temporary/reference-input coverage limitation recorded under 03b remains; this inventory does not claim additional coverage for it. TaskCreate/TaskUpdate tools were unavailable; scope review, evidence inspection, regression verification and documentation reconciliation were tracked in commentary.
