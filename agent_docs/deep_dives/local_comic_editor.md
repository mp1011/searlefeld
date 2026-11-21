# Local Image Creator browser

Run `npm run comic:editor` from the repository root, then open
<http://127.0.0.1:4310>. Stop with Ctrl+C. Set `COMIC_EDITOR_PORT` to choose
another port. The user starts and manages this server; agents must not start it.

This editor is separate from the public Astro website. Choose **Start New Comic**,
then an unused situation to scaffold a comic and generate initial descriptions
through backend `codex exec`. The progress page checks every two seconds and
redirects to Panel Review on success. Panel Review provides editable title,
dimensions/layout, background and character fields. Save before approving.
Restart an already running editor after code changes.

`tools/comic/editor/server.ts` binds only to IPv4 loopback. `app.ts` exposes a
synchronous request router for deterministic route tests without a listening
server. `views.ts` renders escaped HTML with ordinary navigation links, so no
browser build or client JavaScript is needed. Run `npm run comic:editor:check`
and `npx vitest run tools/comic/tests/editor.test.ts` to validate this entry point.

The catalog reads `comic_src`, reusing the scaffold root constant, panels schema,
status reader and stage artifact naming helpers. It shows finished/in-progress
state, the most recently modified existing artwork (full strip or panel stage),
and a placeholder for comics without artwork. A malformed comic displays its
own diagnostic without suppressing other cards. Opening a comic reads the files
again. The editor has a vertical panel list, Full Comic tile and phase navigation.
Panel Review shows descriptions and forms, including character entry addition
and removal; panel count/order and sketch style have no controls. Later phases
show existing stage artwork or an empty state; generation/comparison controls
are implemented by their respective subtasks. Refresh after external edits.

Image requests use `/assets/comics/…` and `/assets/references/…`. The roots are
`comic_src` and `agent_docs/comic_notes/reference_images`. Routes reject parent
segments, encoded separators, drive paths, non-image extensions and canonical
paths escaping through symlinks/junctions. Metadata also stays within its comic
folder. Image responses disable caching so external image replacements appear
on refresh. The server serves no arbitrary repo files. Creation and retry use
POST forms, same-origin checks and redirects; GET/HEAD only observe state.

`editor/jobs.ts` exposes persisted job identity, kind, comic, source, state and
error for later generation actions. Each comic stores `editor-job.json` using
atomic writes. Within the single local editor process, synchronous creation
reserves the situation and a generation lock rejects conflicting actions.
Duplicate submissions return the existing job. Failed jobs retain the folder;
use Start New Comic to find their retry links. Refresh and server restart never
launch jobs. Interrupted jobs become failed with an explicit retry action after
restart. This lock does not coordinate separate CLI or interactive Codex edits;
avoid changing the same comic while generation is running.

`panelEditor.ts` validates form saves with `loadPanels`, `validateLayout` and
`validateReferences`. Reference paths must resolve under the existing reference
root. Saves merge editable fields into freshly read data, preserving source,
style, unknown fields and other panels. A SHA-256 revision token rejects stale
forms with HTTP 409; invalid fields return HTTP 422. Writes use a unique temporary
file and rename, checking the revision again immediately before replacement.
This is optimistic conflict detection, not an interprocess lock for arbitrary
external writers. Error pages keep the last valid files and offer reopening;
Back recovers the submitted form in the browser.

Panel Review acceptance uses `status.json.accepted['3']` with zero-based indexes.
The browser uses one-based panel numbers. Approval persists `editorSelection`
for resuming the next panel/phase; explicit query selection is independent and
GET never changes approvals. Reapproving an earlier phase walks its subsequent
panels, even when downstream approvals exist. Completing review adds stage 3
to `completed` without lowering later progress or removing downstream files.
Earlier-phase links remain accessible. Image-stage approval is reserved for the
generation subtasks, so description approval cannot fabricate image acceptance.

Discovery compares normalized `panels.json.source` paths, including Windows
separators. Scaffolding, prompts, validation and three repair attempts reuse CLI
helpers. Nonzero Codex exits fail the job. Success writes stage 3 (Panel Review)
without recording review approval. `editor/actions.ts` makes selection, status,
retry and redirects testable without a listening server.

Manual review with the user-managed server: confirm the catalog contains current
comic titles and previews, open a card, return via All comics, and refresh after
an external edit. Automated tests exercise these rendered routes with isolated
finished, unfinished, image-free and malformed fixtures; no model calls or
long-running server are needed. No separate heavy suite is configured.

Panel form coverage: `npx vitest run tools/comic/tests/editorPanels.test.ts`.
Tests submit the rendered form fields to the action router, reopen the comic,
inspect files, and verify conflict/validation handling and approval navigation.
Manual review: restart the user-managed editor, open a comic, edit/save a panel,
refresh, approve panels through the Background transition, revisit Panel Review,
and verify later artwork remains. Open Full Comic before assembly to see its
pending state. Do not approve real work merely to test navigation.

## Background generation

`POST /comics/:name/background` starts a persisted `background` job with a
one-based panel number. Duplicate submissions during that job return its identity;
refresh only observes it. Running jobs redirect the comic to a progress page, so
save, approval and regeneration controls are unavailable until the job settles.
Failed jobs expose retry; restarting the editor marks interrupted jobs failed.
The existing single-process generation lock also serializes background jobs.

The per-panel operation in `stages/background.ts` reads saved panels each time,
uses the shared rendering helper, prompt, reference resolver and panel sizing,
and publishes a validated temporary PNG over the current background. Failures
keep the previous background. Reference-only mode crops/resizes mechanically;
when a description requests a crop window it uses the existing non-interactive
crop-selection prompt, never an image-generation prompt. Legacy copy mode copies
exact bytes. Sketch generation remains a CLI workflow outside the browser MVP.
The editor restricts references to the canonical reference root.

Stage 4 approval requires the panel description's approval and an existing
background. Generation never writes approval. Reapproval walks panels in the
same order as Panel Review. Neither regeneration nor approval removes downstream
images or acceptance. Stage image URLs include modification-time versions and
the HTTP server sends no-store responses after replacement.

Manual review: restart the user-managed editor to load code changes, approve a
panel description, generate its background, inspect it, explicitly approve it,
and check the next-panel/next-stage transition. Regenerate and refresh; later
artifacts and approvals should remain. No agent should start a server or approve
real artwork for testing.

## Character scene generation

`POST /comics/:name/character` uses the shared persisted job, retry, locking and
approval flow. It reads saved panel settings, reuses `characterPrompt`, reference
mapping and panel sizing, and invokes only non-interactive Codex. Known cast
references must exist under the reference root. Sketch panels remain outside MVP.
The generated PNG must decode and match both background and panel dimensions.
Inputs are checked again before publishing `00_background_and_character.png`.
No-character panels copy the background exactly without model calls. Failure keeps
the previous composite. Generation never adds stage 5 acceptance; browser approval
requires background acceptance and a matching UI provenance digest.

`00_ui_character.json` records `ui-full-scene` provenance and the published digest.
It is provenance only and grants no approval. UI speech/stitch operations call
`validateCharacterPrerequisites`; this requires stage 5 acceptance and matching
provenance, and throws a readable error without invalidation. Existing earlier edits and downstream artifacts
and approvals are retained intentionally; users decide which phases to revisit.

Manual review with the user-managed server: restart the editor, open Character
Generation after approving a background, generate and inspect the scene, approve,
and observe the next panel or Speech transition. Regenerate and refresh to check
image replacement. Try a panel with no characters. Confirm later artwork remains.
Automated route/job tests cover these actions with fake Codex and real PNGs; no
live model generation or agent-started server is needed.

## Speech generation

`POST /comics/:name/speech` runs `generatePanelSpeech` from `stages/speech.ts`
through the shared persisted jobs, retry and lock mechanism. Bubbles are drawn in code
(no Codex call): `stages/bubbles.ts` lays out default bubbles (stacked from the top in
reading order, tails pointing down toward each speaker's horizontal slot), saves them to the
panel's `bubbles` in `panels.json` when none exist, wraps the exact dialogue with the bundled
Comic Neue Bold (`tools/comic/fonts/`, OFL), builds an SVG with outlined text paths and
rasterises it with sharp. The pure SVG builder is reusable for live previews. Artifact names are
unchanged (`NN_speech.png`, `NN_background_character_speech.png`). Panels with no dialogue get a
transparent layer. The speech tweak prompt was removed (nothing AI-drawn to tweak); the CLI
tweak option just explains this. Temporary outputs keep the previous speech image intact on
failure; changed panel data or character artwork rejects publication.

Prerequisite validation requires approved, matching UI
character scenes and invalidates nothing. Speech approval requires
the selected character scene and a generated speech composite. Generation does not
approve; regeneration preserves later artwork and existing approvals by design.
The final Speech approval persists selection of Full Comic (`stage=7, panel=0`).
Task 8 owns assembly initiation and rebuild controls at that destination.

Manual review: restart the user-managed editor, open Speech, follow Edit dialogue
to save any changes, return and generate, inspect the complete panel, regenerate,
then approve. Check the next Speech panel and final Full Comic transition. Check a
silent panel and a failed job/retry. Automated tests exercise the same rendered
routes with fake Codex and decoded real PNGs; no live generation is needed.

## Reference comparison

The Compare pane has a read-only GET picker and previous/next links. Its `compare`
query parameter is independent of `panel` and `stage`; changing panels resets an
unavailable comparison to the panel background. Comparison browsing never saves
panels, changes approval, or advances the selected phase.

`editor/comparison.ts` uses `resolveReference` for the saved background reference
and `characterReference` for each current cast member. Location browsing includes
image files directly in the current location folder, matching the existing
location-based background selection convention. It does not browse other locations,
follow directory links, or create references. Character sheets use the established
mapping exactly; stale mappings show a repair message rather than guessing a sheet.
All reference URLs pass canonical root confinement and image-extension checks.
Missing background, missing sheets, unmapped cast and empty location/cast states
keep the main editor usable. Image loading and load-failure messages appear in the
comparison pane; replacements are versioned by file modification time.

Other panels of the same comic are also offered (`panel:N`, labelled "Panel N · phase") from the Background phase on.
`panelView.ts` appends them using the selected phase's stage images; panels without artwork show a message. The full-size
Side by Side / Flip modal works unchanged. The standalone `/references` page compares any two reference images.

Validation: `npx vitest run tools/comic/tests/editorComparison.test.ts` covers
fixture location/cast changes, reference bytes, confinement, selection fallback,
and unchanged panels/status. For manual review, restart the user-managed editor,
open a panel, select location and character comparisons, use Previous/Next, switch
panels, and confirm the phase remains selected. Missing sheets should offer a
repair message while generation controls remain available.

## Full comic assembly

Final Speech approval starts a persisted `stitch` job automatically. The Full Comic
view remains accessible before completion and offers Assemble/Rebuild once all
Speech panels are approved. `POST /comics/:name/stitch` explicitly rebuilds after
revisits. GET requests only observe jobs; they never start assembly. Progress,
errors, retry, deduplication and interrupted-job recovery use the shared job system.

Assembly validates approved UI character scenes, requires Speech acceptance for
every panel, and calls the existing `stitchComic` (800×800, established gutters and
layout). Sketch colorization and CLI final-touch prompts are excluded. The atomic
stitch writer preserves an existing comic on missing/invalid panel image failures.
Only successful stitching persists stage 8 and completed stage 7. Image URLs include
modification time so rebuilt output refreshes. Rebuild failures preserve previous
completion/approvals and artwork. Retry reads current disk inputs.

Coverage: `npx vitest run tools/comic/tests/editorStitch.test.ts` decodes output
pixels, checks dimensions/placement, reopens completion, exercises missing-input
preservation/retry, and walks Panel Review → Background → Characters → Speech →
Full Comic through rendered routes with stubbed Codex and real PNGs.
Manual review: restart the user-managed server, finish Speech on a disposable comic,
observe assembly progress and the strip, revisit/reapprove panels and click Rebuild.

## Candidate review (Accept / Reject)

Background, character and speech jobs no longer publish on success. The stage
exposes a produce step (`stagePanelBackground`, `stageCharacterScene`,
`stagePanelSpeech`) returning validated temp files plus digests of the inputs
(`panels.json`, the background or character scene). `EditorJobs` moves those files
into `<comic>/.candidates/<kind>-<panel>/` under their final names, records them in
`editor-job.json` (`candidate`) and sets state `awaiting_review`; the artifacts are
untouched and the generation lock stays held (also after an editor restart).

The job page then shows the candidate through the confined `/assets/comics/...` route
with Accept and Reject POST forms. `POST /jobs/:id/accept` re-checks the input digests
(a changed `panels.json` or source yields a readable 409 and nothing is published; the
job stays reviewable), renames the files into place, writes the character provenance
record for scenes, removes the candidate and settles the job `succeeded` with
`resolution: 'accepted'`. `POST /jobs/:id/reject` deletes the candidate and settles with
`resolution: 'rejected'`. Both redirect to the editor and are idempotent. Neither
touches `status.json` approvals. Mechanical (cropped/copied) results use the same
review. The CLI wrappers (`generatePanelBackground`, `generatePanelSpeech`,
`generateCharacterScene`) still publish immediately by calling the same produce step.

### Tweak
The review page has a `<details>` Tweak form (`POST /jobs/:id/tweak`, field `request`).
`EditorJobs.tweak` rejects empty text, sets `tweaking` (job stays `awaiting_review`, so the
lock holds) and runs one non-interactive agent call (`editor/tweak.ts` `candidateTweakPrompt`:
original prompt, candidate path, user text as a quoted JSON string under `TWEAK REQUEST:`).
The agent writes a working copy; only if it decodes with the candidate's exact dimensions is
it renamed over the candidate and `tweaks` incremented. On failure the candidate is untouched,
`error`/`lastTweak` are kept and the page offers Retry tweak, Accept, Reject. Accept/Reject
are refused while a tweak runs; a restart clears `tweaking` with an error. Mechanical
candidates are tweakable too (no original prompt is included).

Crop jobs record `job.crop` (reference path, source size, window in source pixels). The review page prints
"Crop: WxH px at (x, y) of the SWxSH original" and a "Show original with crop region" toggle (a `<details>`, no
client JS) that displays the reference with the window outlined in yellow.

### Job review inside the editor
Background, character and speech jobs no longer use a standalone page. `GET /jobs/:id` renders the normal comic editor
(sidebar, phase bar, Compare pane) for the job's panel and stage, with `jobPanelSection` (`progressView.ts`) in place of the
phase content: spinner/prompts while running, Retry on failure, and the candidate with Accept/Reject/Tweak when held. The
Compare pane and the full-size modal work on the candidate (`JobOverride.image`). Redirects from `/comics/:name` to a pending
panel job keep the query string (`compare`, `full`), so comparison links survive. Panels and stitch jobs, and comics that fail
to load, still use the standalone `progressView` page. Accept/Reject redirect to the editor as before.

### Extra instructions on generate
Background, character and speech generate/Regenerate forms have an optional "Extra instructions" textarea (`instructions`,
trimmed, max 2000 chars, stored on the job). Every agent prompt of that job gets it appended as a quoted JSON string under
`ADDITIONAL USER INSTRUCTIONS`, and the recorded prompt shows it. Mechanical (crop/copy) results ignore it.

## Preview sketches (stages 4–6)
- Action menu entries "Generate Preview Sketch (stage only)" / "(all stages)" POST to `/comics/<name>/sketch` (`panel`, `stage`, `scope`) and start a `sketch` job (`EditorJobs.sketch`) that reuses the held-candidate Accept/Reject flow.
- Files: all stages → `NN_sketch.png` (same prompt as the CLI `sketchPrompt`); stage only → `NN_<background|character|speech>_sketch.png` (`stageSketchPrompt`: background = room only, character = room + characters, speech = whole panel). They are reference-only: no input digests, so stage images, approvals and `status.json` are never touched, and they are never stitched.
- Accepted sketches appear in the Compare `<select>` ("Preview sketch (stage only)/(all stages)"). Accepting over an existing sketch keeps one `_previous.png`.

## Edit Region (stages 4-5)
- Action menu "Edit Region" (only with an image; not Speech) links to `?panel&stage&region=1`, which shows the image with a drag-to-draw rectangle (`regionView.ts`, script served at `/assets/region.js` because the CSP forbids inline scripts) plus numeric x/y/width/height fields in source-image pixels (the no-JS fallback) and the request.
- `POST /comics/<name>/region` → `EditorJobs.tweakImage(..., box)`. The box is validated synchronously against the PNG header (whole pixels, size > 0, inside the image; 400 otherwise, no job starts). The job is a held `awaiting_review` candidate whose `job.region` stores box + request.
- `runTweak` with a region: the agent gets `regionEditPrompt` (published image path, size, pixel box, JSON-quoted request) and edits a copy of the **published** image; the script extracts the box from the result and composites it over the published image with `sharp` (no blending of edges), so everything outside the box is the original. A size mismatch fails the job and leaves files unchanged. The paste assumes opaque images (stages 4-5 are opaque).
- Reject keeps `job.region` in `editor-job.json`; the redirect carries `region=1` and `readComic` exposes it as `lastRegion` so the next drawing step is pre-filled. The review page's generic Tweak form re-runs the region edit with the new text on the same box. Fix Seams is subtask 06b.
- Test: `tools/comic/tests/editorRegionEdit.test.ts`.

## Waiting spinner, live agent output and Terminate

- `Codex.runNonInteractive(dir, prompt, hooks?)` takes optional `RunHooks`: `onOutput` receives stdout/stderr chunks as they arrive, and aborting `signal` force-kills the process tree (`taskkill /T /F` on Windows).
- `EditorJobs` keeps an in-memory `Session` per job (output tail capped at 200 kB, abort controller). Every agent call goes through `exec()`, which streams into the session and refuses to start once the session is terminated, so a terminated panel-description job does not retry. `terminate(id)` fails the job (or reports a failed tweak) with "Session terminated by user."; Retry works as usual.
- `GET /jobs/<id>/progress` returns `{ busy, state, output }`; `POST /jobs/<id>/terminate` kills the session.
- The spinner is a button opening a `<dialog>` with the output and **Terminate Session**. `/assets/spinner.js` (`SPINNER_SCRIPT`) polls the progress endpoint every 2 s, updates only the dialog text, and reloads the page once `busy` is false. The `Refresh` header is gone; the CSP gained `connect-src 'self'` for the fetch. Without JS, the "Check progress" link still works.

## Editor layout and zoomable images

- `page()` in `views.ts` holds the whole stylesheet (`STYLE`). The comic header is one line (`.topbar`: back link and title). The panel list is a compact sticky sidebar. The Compare pane is sticky next to the stage pane, and drops below it under 1100px.
- Stages 4-6 render `.stage-view`: the artwork, or the region drawing step, comes **first** in `.stage-art`. After it, `.stage-controls` holds the Approve form (with its "approved" note) and then the `.image-actions` grid. Editor images marked `data-zoom` are capped at `calc(100vh - 190px)`, so the whole image fits on screen without scrolling. The region image keeps `width:auto` so its aspect ratio, and the source-pixel mapping of the drag rectangle, stay correct.
- **Zoomable images are explicit.** Only `img[data-zoom]` opens the full-size viewer (`COMPARISON_SCRIPT`) and gets the `zoom-in` cursor. The marked images are stage artwork, the full comic, the comparison image, the held candidate, the crop original, and catalog artwork. Sidebar panel thumbnails, which are navigation links and get `cursor:pointer`, are not marked. Neither are the region drawing image and the reference-picker thumbnails. When you render a new image, add `data-zoom` only if clicking it should open the viewer.
- Test: `tools/comic/tests/editorLayout.test.ts` (rendered DOM order and zoom markers).

## Speech position editor

On the Speech stage, "Edit Speech Positions" (`?panel=N&stage=6&positions=1`) appears for a non-sketch panel with a character image and saved `bubbles`. `editor/speechPositions.ts` owns the view, the client script (`/assets/speech-positions.js`) and the server logic. Design choice: the preview is rendered **on the server** — the script debounces drags and sets a transparent overlay `<img>` to `GET /comics/:name/speech-preview?panel=N&boxes=<json>`, which returns the SVG from the same `buildBubblesSvg` that writes the saved layer, so text re-wraps live with no font code in the browser. Drag handles are plain divs positioned in displayed pixels; values are converted to source pixels and written into numeric `bubble.N.*` inputs, which are also the no-JavaScript fallback.

`POST /comics/:name/speech-positions` validates (same bubble count and speakers, boxes inside the character image, minimum size), writes `panels.json`, clears only that panel's `accepted['6']` via `revisitPanel`, then redirects to the ordinary speech job, which re-renders the layer and composite from the saved bubbles with no Codex call. Moving a bubble also moves its tail; tail-only dragging is subtask 03. The minimum size floor is capped at a bubble's saved size so small default bubbles can be saved unchanged. PNG dimensions are read from the header because the routes are synchronous. Tests: `tools/comic/tests/editorSpeechPositions.test.ts`. Manual check (user-run server): drag/resize, confirm, compare the saved composite with the preview.

## Bubble/dialogue sync
`reconcileBubbles(panel, size, font)` (`tools/comic/stages/bubbles.ts`) matches saved bubbles to dialogue by speaker and order of appearance. Matched bubbles keep box position and tail and only grow (height first, then width, clamped to the panel) when the text no longer fits; new speakers get the default placement; bubbles without a line are dropped. It runs on panel-form save (`savePanel`, when the character image exists), in `ensureBubbles` before speech generation, and in the speech position editor view/preview/save. `pngSize` lives in `fsutil.ts`.

## AI-suggested bubble positions
"Suggest positions" (Speech stage, inked panel with a valid character scene and dialogue) POSTs `/comics/:name/suggest-positions` → `EditorJobs.suggestPositions`, an ordinary `speech` job with `suggest: true`. Before the usual code-drawn render, `applySuggestion` runs one non-interactive Codex call (`suggestPositionsPrompt` in `stages/suggestBubbles.ts`: image path, panel pixel size, speakers/lines as quoted JSON) asking for a JSON file in `.candidates/`. `parseSuggestions` treats it as untrusted: bad JSON, wrong count or speakers throw; coordinates are clamped to the panel (min box size, `clampTail`); then `reconcileBubbles` grows boxes that cannot fit the text. The result is saved with `commitPanels`; if the re-render then fails, panels.json is restored. On success this panel's speech approval is cleared. Failures leave panels.json, status and images unchanged and surface as a failed job with Retry. Tests: `tools/comic/tests/editorSuggestPositions.test.ts` (fake Codex). Manual check (user-run server, real model): suggest on a real panel and open it in Edit Speech Positions.

## Character stage: per-character record
- Per-panel `NN_character.json` (`tools/comic/editor/characterStore.ts`): `{characters: [{layerOrder, prompt, stage}]}` indexed like `panel.characters`; `panels.json` is untouched. `stage` is `render | approved`. There is no Pre-Render phase and no draw region any more; legacy `pre-render`/`positional`/`full` records load as `render` and a saved `drawRegion` is ignored.
- Valid layer orders = 0 (nothing in front of the character) plus the orders of the layers of the panel's background source (`00_background.json` → `listLayers`). The character is drawn in front of the selected layer; only orders above `layerOrder` are composited in front of it. The Render form carries a Layer order select; `/character-render` saves it (`saveLayerOrder`) before starting the job.
- `/comics/:name/character-back` (`returnToRender`) sends an Accepted character back to Render.

## Character stage: one-pass render
- Phases are Render -> Accepted (`CHARACTER_PHASES`); stored stages `render | approved`.
- `POST /comics/:name/character-render` (`panel`, `character`, optional `tweak`) starts a `character` job with `onepass: {character, tweak}` (`EditorJobs.onepass`). `renderOnepass` in `editor/characterOnepass.ts` passes a copy of the source image (the panel background, or the latest earlier approved character's image), the reference sheets, the character's action text, front background layers (by layer order) and the optional prompt. No pixel-diff rejection; only the panel size is checked. Regenerate never passes the previous image.
- Output `NN_character_{slug}_onepass.png` (`onepassImageName`, slug from `characterSlug`). `POST /character-image-accept` records `approvedImage` on the entry and sets `approved`; `returnToRender` removes the image and also resets and deletes later characters' images and approvals.

## Character stage: reposition the extracted image
- The Render page shows **Reposition Character** once the character is extracted (`image: 'extracted'`). It opens `GET /comics/<c>/character-reposition?panel=&character=` (`editor/characterReposition.ts`, routed through `routeCropAction` because saving is async); `POST` to the same path saves.
- The entry's `transform` is `{ dx, dy, scale }`: the extracted image is scaled about its own top-left corner, then moved by (dx, dy). `overlayComposite` clips to the source bounds (sharp rejects out-of-bounds overlays). Scale must be 0.05-10; dx/dy are rounded to whole pixels.
- Saving rebuilds `_overlay.png` from the untouched `_extracted.png` (front layers on top). A new extraction or a one-pass re-render (`discardExtraction`) and sending the character back clear the transform.
- The editor box wraps the opaque content bounds (`contentBounds`); corner handles keep the aspect ratio. The drag maths (`dragBox`, `boxOf`, `transformOf`) is source text shared by the server tests and the browser script `/assets/reposition.js` (the CSP forbids inline scripts). The editor does not preview front layers; they appear in the saved overlay.

## Character sizes and measure silhouettes
- Heights live in `agent_docs/comic_notes/reference_images/character/character_sizes.json` (`standingCm`, optional `sittingCm` defaulting to round(0.72 x standing), optional `turnaround`). Chinese Room is a monitor and is not listed. `tools/comic/characterSizes.ts` is the pure loader/validator (errors name the character) and resolves silhouette paths: `character/<slug>/<slug>-measure-{standing,sitting}.png` with a `.prompt.json` sidecar.
- Page `GET /character-sizes` (linked from the index) lists heights and silhouette thumbnails or a "Silhouette missing" placeholder; a bad config shows a readable `role=alert` error. `POST /character-sizes/generate` (`character` slug, `pose`) starts an in-memory `CharacterSizeJobs` job (`editor/characterSizes.ts`, one at a time, spinner/terminate under `/character-sizes/jobs/<id>`). The agent draws a figure on white from the turnaround sheet; `makeMeasureSilhouette` thresholds it to one solid colour, transparent, trimmed to the figure, so pixel height = configured height. Nothing is saved on failure.
- Test: `tools/comic/tests/characterSizes.test.ts`. Manual check (user-run server, real model): generate one silhouette and confirm it appears.

## Background Measurement (floor scale)

`/background-measurement?source=<location image id>` lets the user drag four floor corners over a location
image, enter the floor's real `widthCm` × `depthCm`, and optionally mark a vertical reference (base/top of an
upright object of known height). It is linked from the index and the layer splitter. Saving writes the sidecar
`location/<area>/<name>.scale.json` (not under `location_layers/`); invalid input returns 400 and keeps the old file.

The maths lives in `tools/comic/floorScale.ts` as source text (`FLOOR_MATH`) shared by the server and
`/assets/floor-scale.js`: `imageToFloor`/`floorToImage` (homography), `horizon`, `pxPerCmAt(scale, point)`
(calibrated by horizon + reference, else the local horizontal px/cm, "estimated"), `isCalibrated`, `cropScale`,
`validateScale`, `floorGridLines`. Quad order is floor order: (0,0), (W,0), (W,D), (0,D). A reference is valid
only if its base is below the horizon and its top is higher (nearer the horizon) than its base.

### AI floor estimate
When a location image has no `.scale.json`, the Background Measurement page offers **Estimate floor with AI** (`POST /background-measurement/estimate`, `editor/floorEstimate.ts`, `EditorJobs.estimates`). An in-memory job (spinner/terminate under `/background-measurement/jobs/<id>`) asks the agent, with the cast heights and monitor size as hints, to write a JSON floor quad, `widthCm`/`depthCm` and optional `verticalRef`. `parseFloorEstimate` treats it as untrusted (bare JSON or a fenced block only) and applies the same `validateScale` as manual saves; invalid answers are retried twice with the rejection reason, then the job fails and the page shows the error. A valid answer is written only to the draft `tmp/floor-estimates/<source>.draft.json`; the page loads it as an unsaved form marked "AI estimate — not saved" with a hidden `origin=ai`. Save writes the sidecar with `origin: "ai"` and removes the draft; a later save from the saved page records `"human"`. Test: `tools/comic/tests/floorEstimate.test.ts` (stub agent).

### Estimate floor from character positions
Reference characters on the page can be resized with the yellow top-right grip (bottom-centre anchor and aspect kept; in-page `heightPx` override, never persisted; "Reset size" clears it) and each label shows its scale factor (chosen px height ÷ the scale's prediction). **Estimate Floor from Character Positions** is always visible; it uses standing references only and fills the form as an unsaved draft (nothing is written until Save). `fitFloor` in `FLOOR_MATH`: one reference, or anchors at the same depth, rescales `widthCm` (and a vertical reference's cm); several depths grid-search a far-edge width shift `t` (the horizon only moves if the quad corners move), solve the scale `k` in closed form, synthesise a 100 cm vertical reference, and reject fits whose worst mismatch exceeds 25%. Tests: `tools/comic/tests/floorFit.test.ts`.

## Character Measure phase (per panel)
- Stage 5 main page shows "Not measured" / "Measured <timestamp>" and a Measure link to `GET /comics/<name>/measure?panel=N` (`editor/characterMeasure.ts`; script `/assets/measure.js` shares `FLOOR_MATH`). `POST` of the same URL commits.
- The panel's source `<name>.scale.json` is re-expressed in panel pixels with `cropScale` (record region from `NN_background.json`, panel output size). Characters without a sizes entry or without both silhouettes are listed as "not measured" and skipped.
- Form fields per measurable character index `i`: `pose{i}`, `x{i}`, `y{i}`. Commit writes `NN_measure.json` (0-based `NN`, like the background files) via `tools/comic/measureStore.ts`: name, pose, anchor, box `{x,y,w,h}`, `heightPx`. An anchor on or above the horizon is a 400 naming the character; no scale file is a 409 and the view disables commit; an uncalibrated scale shows an "estimated" warning only.
- `readMeasure` returns undefined if the file is corrupt or its character list differs from the panel's current measurable list. Re-saving the stage 4 crop (`applyCrop`) and revisiting stage 4 (`STAGE_FILES[4]`) delete `NN_measure.json`.

## Measured render context (character_scale 06)
- `tools/comic/editor/characterGuide.ts`: with a committed `NN_measure.json`, `preparePlacement` writes `NN_character_<slug>_guide.png` (background + tinted silhouette of the character, dashed outlines for the others) and returns a prompt clause (box, px height, other boxes, guide role). `onepassPrompt` takes it as a trailing `placement` argument; the tweak prompt passes it too so tweaks keep the size.
- Gate: `jobs.characterJob` (onepass) calls `requireMeasured` → 409 pointing to Measure for measurable characters in unmeasured panels. Characters outside the sizes config render as before.
- `writeMeasure`/`removeMeasure` delete the panel's guide images. The character page shows the guide and "Placed at N px tall"; the reposition page draws the measured box (`data-rp-measured`).
