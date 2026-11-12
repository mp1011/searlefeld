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

## Character stage: pre-render inputs
- Per-panel `NN_character.json` (`tools/comic/editor/characterStore.ts`): `{characters: [{layerOrder, drawRegion{x,y,w,h}, prompt, stage}]}` indexed like `panel.characters`; `panels.json` is untouched. `stage` is `pre-render | positional | full | approved`.
- Valid layer orders = 0 plus the orders of the layers of the panel's background source (`00_background.json` → `listLayers`). Draw region is in panel pixels (the background PNG is panel-sized) and must lie inside the panel.
- Routes (POST, then redirect to `?panel=N&stage=5`): `/comics/:name/character-inputs` (save), `/character-confirm` (needs a saved region → `positional`), `/character-back` (any stage → `pre-render`, values kept). Inputs are only editable while `pre-render`.
- The view (`characterStageView.ts`) reuses `REGION_SCRIPT` via `.region-editor` + `data-region-*` fields. The old full-scene generate/tweak/region/reference controls no longer render at stage 5 (the routes remain).

## Character stage: positional render
- `POST /comics/:name/character-render` (`panel`, `character`) starts a `character` job with `positional: {character}` (`EditorJobs.positional`); it publishes directly (no Accept/Reject) and reuses the lock, session and error display. Only valid for a character in stage `positional`.
- `editor/characterPositional.ts`: two agent runs per render. (1) `positionalPrompt` (draw region, layer order, background layers with order ≥ the character's as image paths, reference sheets, JSON-quoted extra prompt) has the agent draw the character normally on the background with no shadows and no background changes. (2) `removeBackgroundPrompt` has the agent make every background pixel transparent at the same size. The removal prompt asks for a generous, non-pixel-accurate cutout (keep background rather than lose character). `extractTransparentLayer(cutout, original)` errs generous too: it closes gaps, fills enclosed holes and grows the cutout's visible pixels by a few px, fills that mask with the original render's pixels (so agent over-erasing is recovered), and bounds the mask (no visible pixels → error); `renderPositional` orchestrates. (The earlier magenta-key approach was dropped.)
- Outputs per character C of panel N: `NN_character_C_positional.png` (flattened render) and `NN_character_C_placeholder.png` (transparent layer); `placeholderRect` is saved in `NN_character.json`. The agent image must decode and match the panel/background size; nothing is written on any failure. Re-render overwrites. Test: `tools/comic/tests/characterPositional.test.ts`.

## Character stage: placeholder editing
- `editor/characterPlaceholder.ts`: `PLACEHOLDER_MATH` / `dragRect(rect, handle, dx, dy, bounds)` is the pure drag/resize maths (handles `move`, `n s e w ne nw se sw`; free non-uniform resize, clamped to the panel, min 1x1). It is source text shared with the browser (`PLACEHOLDER_SCRIPT`, served at `/assets/character-placeholder.js`; CSP forbids inline scripts). The view (`placeholderHandles`) renders inside `.placeholder-editor` with `data-placeholder-*` hooks.
- `GET /comics/:name/character-preview?panel&character[&x&y&w&h]` (in `routeCropAction`, async) composites background + placeholder (saved layer cropped to the saved rect, stretched into the given or saved rect) + background layers with order **strictly greater** than the character's layer order. Writes nothing. Note the positional prompt uses `>=`; the preview follows the plan (equal order does not hide).
- `POST /character-placeholder` validates with `validateDrawRegion` (400 otherwise), requires stage `positional`, rewrites `NN_character_C_placeholder.png` as the stretched layer on a transparent panel canvas (so the layer always matches `placeholderRect`) and saves the rect. `POST /character-positional-confirm` (needs a rect) → `full`; `/character-positional-back` (`full` → `positional`); `/character-back` still returns to pre-render. Test: `tools/comic/tests/characterPlaceholder.test.ts`.

## Character stage: integrated full render
- `characterFull.ts` supplies the background (including previously approved characters) and saved resized transparent placeholder as separate image references. The placeholder is inspiration for placement, scale and pose only; it is never pasted into the input scene. The prompt requires image generation to redraw the character with matching perspective, lighting, colours and linework, natural contact points, contact/cast shadows and environmental deformations (for example, compressed cushions). It explicitly forbids copying or compositing placeholder pixels into the result. Foreground layer references establish occlusion.
- The validated panel-sized result is published in full: effects outside `placeholderRect` are retained. Background preservation is an agent instruction rather than a pixel lock, since shadows and deformations can cross the rectangle. Each approved full image is a cumulative scene; the last approved character image in panel order supplies the next base, including its environmental effects. Invalid dimensions and agent failures leave existing output unchanged.
- Tests: `tools/comic/tests/characterFull.test.ts` checks the actual scene passed to a fake agent, prompt directions, publication outside the rectangle, size rejection and confirmation. Real-model artistic quality still requires visual review.

## Full Render tweak and background preservation
- `character-full-render` accepts an optional `tweak` field. With an existing full render, the previous render is supplied to the agent as context and the tweak text as the requested change; the validation base is still the cumulative approved scene.
- The agent writes a JSON effect rectangle (`{x,y,w,h}`, must contain the placeholder rect, clamped to the panel). Pixels outside it are compared with the base (`outsideDifference`, tolerance 24/channel); more than 2% changed rejects the render, otherwise outside pixels are restored from the base (`restrictToRect`). Inside the rectangle the prompt asks the agent to preserve background pixels except for intentional shadows/deformation.

## Full Render area of effect
- `effectRect?: {x,y,w,h}` on a character entry in `NN_character.json` is the Full Render's area of effect: the region the render may change (shadows, deformations). It always contains `placeholderRect` (`containsRect` in `characterStore.ts`). Distinct from `placeholderRect`, which is the positional stage's rectangle.
- `renderFull`: no saved `effectRect` → the prompt asks the agent for a rectangle (`rectFile`) and the first valid one (`parseEffectRect`) is saved after a successful publish. Saved `effectRect` → the prompt states it as fixed (`extra.effectRect`), no rectangle file is requested, and it is used for `outsideDifference`/`restrictToRect`. It only changes when the user edits it.
- `withPlaceholderRect` (used by `savePlaceholderRect` and `renderPositional`) drops a saved `effectRect` that no longer contains the new placeholder rect, so the agent re-derives it.
- UI: the Full Render view's "Show Area of Effect" button opens `?...&effect=1` (`characterStageView.ts`), reusing the placeholder drag editor (`.placeholder-editor`, no preview) over the full render (or background). It defaults to the placeholder rect when unset. `POST /comics/:name/character-effect` (`saveEffectRect` in `characterFull.ts`, routed in `routeCropAction`) validates with `validateDrawRegion`, requires containing the placeholder rect, and requires stage `full`/`approved`. Saving does not discard the full render. Tests: `tools/comic/tests/characterFull.test.ts`.
