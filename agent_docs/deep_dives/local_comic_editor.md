# Local Image Creator browser

Run `npm run comic:editor` from the repository root, then open
<http://127.0.0.1:4310>. Stop with Ctrl+C. Set `COMIC_EDITOR_PORT` to choose
another port. The user starts and manages this server; agents must not start it.

This editor is separate from the public Astro website. Choose **Start New Comic**,
then an unused situation to scaffold a comic and generate initial descriptions
through backend `codex exec`. The progress page checks every two seconds and
opens Panel Review once generation and any new-character confirmation are
complete. Panel Review provides editable title,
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
again. The editor has a vertical panel list, a Full Comic tile and a horizontal
comic-wide stage list. The active step is highlighted, earlier steps offer a
return action, and later steps become reachable through Next as artifacts are saved.
Panel Review includes editable descriptions and character add/remove actions.
Background mode and reference path are preserved when saving the form. Later phases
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

Background Generation advances directly to Full Background. Saved navigation stage 7
(the retired Background Adjust step) resumes at Full Background; stage IDs 1–6
retain their meanings. Existing valid accepted adjustments remain the effective
backgrounds for stitching and character work, with original backgrounds as fallback.
No adjustment acceptance is required. Modified source backgrounds remain available
through **Create Modified Backgrounds** on home.

Discovery compares normalized `panels.json.source` paths, including Windows
separators. Scaffolding, prompts, validation and three repair attempts reuse CLI
helpers. Nonzero Codex exits fail the job. Success writes stage 3 (Panel Review)
without recording review approval. `editor/actions.ts` makes selection, status,
retry and redirects testable without a listening server.

Initial panel descriptions keep the situation's unfamiliar named cast members
in panel character entries and put named off-panel mentions in the optional
`mentioned_characters` array. Unnamed roles can use `named: false`. The CLI and
editor compare those names against cast notes, built-in cast references and the
character sizes config. Case and separator variants are matched together.

When the draft contains a new name, both entry points offer to add the names
before Panel Review. Adding creates a starter Markdown note under
`agent_docs/comic_notes/characters/secondary characters/`. Continuing without
adding leaves the names in the comic. Artwork and measurements can be added
separately. The editor keeps an unanswered confirmation in `editor-job.json`;
after a restart, use **Start New Comic → Review new characters** to reopen it.
If the draft changes while the confirmation is open, the editor shows the
current names before creating any notes. Tests drive the Stage 2 CLI handler and
editor routes with generated drafts from a test runner.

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

## Modify Image

Open **Modify Image** from the Image Creator home page. The gallery walks the
reference image library recursively, skipping paths containing `revisions` or
`location_layers`. The Character and Location filters show images under the
corresponding folders.

The editor opens with **Original** selected. Use the sidebar thumbnails to
select an image for the next prompt. **Generate** shows progress and opens the
new revision when it is ready. **Compare** opens the shared full-size viewer
with **Side by Side** and **Flip** controls. When a revision is selected, the
Original row also offers **Compare**.

To attach another image, include its repository-relative path under
`agent_docs/comic_notes/reference_images/` or `comic_src/` in the prompt.
The editor attaches up to four additional images alongside the selected image.

Revisions for `foo.png` live in the sibling `foo_revisions/` folder. Each new
revision takes the highest number in the folder plus one. **Accept** publishes a
revision to the original path and returns to the Original preview. The first
acceptance saves `000.png` as a backup. Accept that backup to restore the
original. Revision files stay on disk until deleted and are ignored by Git.

`tools/comic/tests/editorImageModification.test.ts` exercises the routes with a
fake Codex runner and real image files.

## Anonymous character library

Open **Anonymous Characters** from the Image Creator home page. **Add New**
opens a form for an identifier and a visual prompt. Existing identifiers warn
while typing, and the server asks for fresh confirmation if the saved files
changed after the form loaded. The job result retains the prompt and shows both
saved cutouts with another Generate button.

The standing image provides the sitting image's identity reference. The editor
validates both PNGs before publishing the pair under
`reference_images/character/background/anonymous/` with `_stand.png` and
`_sit.png` suffixes. New identifiers use lowercase, and lookup ignores case.
The gallery shows complete filename pairs. Its versioned URLs follow the saved
image bytes. If one replacement fails, the editor restores any file already
replaced. Job pages are available for the lifetime of the editor process.

The route tests exercise generation with a fake runner and real PNGs. With the
user-managed editor restarted, generate a pair and check identity, full-figure
framing and transparent edges. Regenerate that identifier and reopen the gallery
to verify both previews use the replacement artwork.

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

On the Panel Detail overview, **Overlay Only** saves a per-panel cast setting.
Panel Detail generation skips that character, and Speech still reads their
dialogue from the panel description. When you review a new overlay prompt, the
editor adds the marked character's expression sheet if the reference library
has one. The prompt review lets you change the attachment before generation.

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

## Basic character image generation

The stage 5 prompt form offers **Generate (advanced)** and **Generate (basic)**
for the whole panel and for an individual character in Render. Basic sends the
prompt straight to image generation with the panel background and pixel
dimensions. With **Use Existing Image as Context** checked, it also attaches
the current image for the selected scope as the edit target. For an extracted
character, this is the displayed overlay.

Basic skips reference checks and lookup. To supply another reference, include
its image path in the prompt.

The basic result opens in an image-only review. **Accept image** saves it,
**Resize and Accept Image** fits a size mismatch to the panel, and **Discard
image** leaves the previous image intact. A basic character result is saved as
a one-pass render. A basic whole-panel result becomes the current character
scene and keeps the previous version available for comparison.

## Prompt review before initial character rendering

Render and Regenerate on an individual character now prepare an image prompt first.
The preparation spinner changes to **Review image prompt**, with the agent's complete
editable image prompt, ordered absolute input paths and roles, and previews of all
available inputs. Missing inputs show a replacement error. Resolve reference questions
in the prompt/input fields and clear their question lines before saving.

Use **Save review edits / refresh inputs** to inspect changes, then **Generate reviewed
image**. Clicking Generate with unsaved edits saves a fresh review and waits for another
explicit submission. **Cancel generation** preserves the previous render, extracted
image, overlay and approvals. Image acceptance remains the later **Accept Character
Image** step. Generation failures and size-mismatch retries prepare a new prompt review;
there is no automatic image regeneration in this path.

The flow reuses the existing `Codex` launcher and configured image AI. `characterOnepass.ts`
builds local source/placement inputs and later checks and publishes the generated PNG.
`characterPromptReview.ts` asks the agent to write a structured prepared-request JSON
artifact and stop, reads it into the job, and later invokes generation with the approved
values. It includes chosen references and comic rules during preparation, before review.
`promptReview.ts` validates requests, snapshots input contents, renders the shared review
form and constructs the execution instruction. Generation receives the reviewed prompt
verbatim and the reviewed ordered inputs/options; no visual instructions are appended
by the editor's general recording/rules wrapper after review.

**One character per request.** `prepareOnepass` sets `excludedCharacters` to the panel's
other characters, measured or not. The renderer (`imageRequest.ts`) then adds a `# Scope`
section above the precedence list ("Draw only X. Do not draw Y"), adds "draws only X" to
the intro, notes under `# Panel` that the description covers the whole panel, and adds
"Do not draw Y" to General Instructions. Preparation is told to restate cross-panel
references ("match panel 1") in terms of X alone. Without this, the panel description
("Roko plays while Max watches") ranks above the general "no other characters" rule, and
an attached two-character panel image adds to it, so the generator draws the whole cast.
Whole-panel requests (`panelRequestFields`) leave `excludedCharacters` unset.

`editor-job.json` persists `awaiting_prompt_review`, the prepared request, revision,
input digests and preparation context. Pending reviews hold the editor generation lock
and survive restart without starting an agent. Temporary source inputs remain until
submission or cancellation. Submission rejects stale revisions and changed input contents;
saving refreshes the previews/digests and creates a new revision. Changed panel, character,
measurement or source context requires cancellation and preparation again. Repeated
submission of the same revision returns the existing job, including after restart.
The routes are `POST /jobs/:id/prompt/{save,submit,cancel}`; GET only observes state.

Application control flow enforces the preparation/review/generation sequence. Preparation
instructs the existing agent not to invoke image generation; execution instructs it to
use approved values with its existing tool and to stop instead of making an unreviewed
repair. These instructions rely on agent compliance. This integration does not intercept
internal tool arguments or remove image capabilities from the preparation process.
Logs distinguish **Prepare image prompt** from **Generate reviewed image**.

Coverage: `tools/comic/tests/promptReview.test.ts` drives the real action router with a
recording Codex launcher and real PNGs, checking preview bytes, saved/submitted payloads,
launch counts, cancel/restart, stale content/revisions, unresolved/missing references,
comic confinement, failed preparation/generation, and preservation of previous artwork.
Other generation operations retain their existing behavior until their prompt-review
subtasks are implemented. No separate heavy suite is configured. For browser review,
restart the user-managed editor, render a disposable character, inspect and edit the
prepared request, and cancel or explicitly submit it; automated verification uses no
server or real model/image calls.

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
every panel, and calls the existing `stitchComic` (2400×2400, established gutters and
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

**Generate Carosel Images** exports one PNG per row to `carosel/row_NN.png` and
opens the carousel review page. **Review carousel images** reopens the saved set.
Each row displays its pixel dimensions and aspect ratio. For a row that needs
adjustment, drag the 16:9 crop box or use the position controls. The box starts at
the largest size that fits. Reduce **Crop size** to move it farther across the row.
The editor shows the selected size and offsets in pixels. Open **Crop with padding**
to move or expand the frame beyond the source image. The padded frame starts
around the whole row and fills any space beyond the image with white. Open
**Force 16:9** to preview stretching the whole row. Approving an edit replaces
that row's export in place. If the row changed since the review page loaded,
reopen the page before approving. Generating again replaces the export set with
fresh rows from the comic.

**Generate Full Background** starts a `full-background` job at
`POST /comics/:name/full-background`. The job reads the saved `panels.json` and
stage 4 `NN_background.png` files, then uses the final strip's canvas and gutters to
write `full_background.png` plus `full_background.json` (`{width,height,panels:[{panel (1-based),x,y,width,height}]}`), both derived from the same `layoutPanels` rectangles in `stitchComic` (`layoutOutput` option); missing backgrounds throw before either file is written. The Full Comic tab loads the saved reference with
a versioned image URL, independently of panel approvals. If a background is missing,
the job identifies the panel in the tab and keeps the previous reference visible.
Retry rereads the layout and inputs. The editor stitch tests check the rendered form,
panel edges and gutters, regeneration, and recovery through Retry.

After generating the full background, basic and advanced single-character
renders use it as their canvas. The editor assembles accepted character artwork
over the reference with `layoutPanels` and translates placement measurements
into full-canvas coordinates. Rebuild the reference after changing the layout.
The generated preview shows the original canvas with only the selected panel's
rectangle replaced. A result with different canvas dimensions can be discarded
or regenerated.

Accept Image saves the standard panel-sized PNG for extraction and other panel
tools. It also retains the native rectangle beside that PNG so subsequent
full-comic renders reuse the accepted pixels without resampling them. Accept
Character still controls character-stage approval. The review checks the layout,
stitched reference, and accepted source files again before saving the crop.

The Compare pane prints the selected image's repository-relative path (`<code id="comparison-path">`, via `repoPathForUrl`) so it can be copied into prompts. Test: `referencePath.test.ts`.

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

## Preview sketches

The stage and all-stages sketch actions start one image generation from the
saved panel description, without prompt review or reference checks. Character
stage-only sketches omit dialogue. The result replaces the stage image and keeps
its previous version for comparison. Saving the sketch leaves approval status alone.

**Generate Preview Sketch** on Full Comic starts one image generation for the
whole strip using the saved panel rectangles and descriptions. The prompt links
each named cast member to the numbered turnaround and expression images in the
request. Missing sheets are omitted and the written appearance still applies.
The resulting PNG is saved as `comic_preview_sketch.png`. A failed run or an edit to the comic during
generation preserves the existing preview. Route coverage uses fake image generation
in `editorPreviewSketch.test.ts` and `editorFullSketch.test.ts`.

## Edit Region (stages 4-5)
- Action menu "Edit Region" (only with an image; not Speech) links to `?panel&stage&region=1`, which shows the image with a drag-to-draw rectangle (`regionView.ts`, script served at `/assets/region.js` because the CSP forbids inline scripts) plus numeric x/y/width/height fields in source-image pixels (the no-JS fallback) and the request.
- `POST /comics/<name>/region` → `EditorJobs.tweakImage(..., box)`. The box is validated synchronously against the PNG header (whole pixels, size > 0, inside the image; 400 otherwise, no job starts). The job is a held `awaiting_review` candidate whose `job.region` stores box + request.
- A region edit (like other Panel Detail tweaks and Fix Seams) first prepares a prompt review (see "Prompt review for candidate edits" below); nothing generates until **Generate reviewed image**. The reviewed prompt carries `regionEditPrompt` (a retained copy of the published image, size, pixel box, JSON-quoted request) and edits a copy of the **published** image; the script extracts the box from the result and composites it over the published image with `sharp` (no blending of edges), so everything outside the box is the original. A size mismatch fails the job and leaves files unchanged. The paste assumes opaque images (stages 4-5 are opaque).
- Reject keeps `job.region` in `editor-job.json`; the redirect carries `region=1` and `readComic` exposes it as `lastRegion` so the next drawing step is pre-filled. The review page's generic Tweak form re-runs the region edit with the new text on the same box. Fix Seams is subtask 06b.
- Test: `tools/comic/tests/editorRegionEdit.test.ts`.

## Prompt review for candidate edits, regions and seams

Character-scene tweaks, region edits and **Fix Seams** (including each
retry or changed follow-up) show the same **Review image prompt** page as character renders
before any image is generated, with the held candidate still visible. Each review lists
ordered inputs with previews and pixel dimensions: the edit target (a retained copy of the
held/published image), or the composited image
for seams. Region and seam boundaries, preservation and output instructions, comic rules and
chosen references are in the prompt before review. **Cancel generation** returns to the held
candidate's Accept/Reject review and leaves the published image and candidate unchanged. A seam
fix always creates its own review; it never runs under the earlier region approval.
Acceptance of the candidate stays a separate later step; region-only compositing and the
seam-band publication are still done by script after the reviewed generation
(`candidateReview.ts`). Restarting or refreshing never submits; lost temporary inputs or changed
sources require cancelling and preparing again. Speech tweaks prepare and generate from the initial POST. They still use the keyed speech guide and validate the scene before publishing. Test: `tools/comic/tests/editorCandidateReview.test.ts`.

## Waiting spinner, live agent output and Terminate

- `Codex.runNonInteractive(dir, prompt, hooks?)` takes optional `RunHooks`: `onOutput` receives stdout/stderr chunks as they arrive, and aborting `signal` force-kills the process tree (`taskkill /T /F` on Windows).
- `EditorJobs` keeps an in-memory `Session` per job (output tail capped at 200 kB, abort controller). Every agent call goes through `exec()`, which streams into the session and refuses to start once the session is terminated, so a terminated panel-description job does not retry. `terminate(id)` fails the job (or reports a failed tweak) with "Session terminated by user."; Retry works as usual.
- `GET /jobs/<id>/progress` returns `{ busy, state, output }`; `POST /jobs/<id>/terminate` kills the session.
- The spinner is a button opening a `<dialog>` with the output and **Terminate Session**. `/assets/spinner.js` (`SPINNER_SCRIPT`) polls the progress endpoint every 2 s, updates only the dialog text, and reloads the page once `busy` is false. The `Refresh` header is gone; the CSP gained `connect-src 'self'` for the fetch. Without JS, the "Check progress" link still works.

## Editor layout and zoomable images

- `page()` in `views.ts` holds the whole stylesheet (`STYLE`). The comic header is one line (`.topbar`: back link and title). The panel list is a compact sticky sidebar. The Compare pane is sticky next to the stage pane, and drops below it under 1100px.
- Stages 4-6 render `.stage-view`: the artwork, or the region drawing step, comes **first** in `.stage-art`. After it, `.stage-controls` holds the Approve form (with its "approved" note) and then the `.image-actions` grid. Editor images marked `data-zoom` are capped at `calc(100vh - 190px)`, so the whole image fits on screen without scrolling. The region image keeps `width:auto` so its aspect ratio, and the source-pixel mapping of the drag rectangle, stay correct.
- **Zoomable images are explicit.** Only `img[data-zoom]` opens the full-size viewer (`COMPARISON_SCRIPT`) and gets the `zoom-in` cursor. The marked images are stage artwork, the full comic, the comparison image, the held candidate, the crop original, and catalog artwork. Sidebar panel thumbnails, which are navigation links and get `cursor:pointer`, are not marked. Neither are the region drawing image and the reference-picker thumbnails. When you render a new image, add `data-zoom` only if clicking it should open the viewer.
- **Stage 5 docked workspace.** Stage 5 renders `.stage-view.character-workspace` with three regions in order: `data-region="image"` (flex-fills the free height, image scaled to fit), `data-region="prompt"` (empty placeholder for the prompt UI), and `data-region="controls"` (docked at the bottom, scrolls internally past 35vh). At >=1100px wide, `body:has(.character-workspace)` locks the page to the viewport height so the page never scrolls; below that it falls back to normal scrolling. The per-character page puts the Approve form in the controls region too. Stages 4 and 6 are unchanged.
- Test: `tools/comic/tests/editorLayout.test.ts` (rendered DOM order and zoom markers).

## Speech position editor

On the Speech stage, "Edit Speech Positions" (`?panel=N&stage=6&positions=1`) appears for a non-sketch panel with a character image and saved `bubbles`. `editor/speechPositions.ts` owns the view, the client script (`/assets/speech-positions.js`) and the server logic. Design choice: the preview is rendered **on the server** — the script debounces drags and sets a transparent overlay `<img>` to `GET /comics/:name/speech-preview?panel=N&boxes=<json>`, which returns the SVG from the same `buildBubblesSvg` that writes the saved layer, so text re-wraps live with no font code in the browser. Drag handles are plain divs positioned in displayed pixels; values are converted to source pixels and written into numeric `bubble.N.*` inputs, which are also the no-JavaScript fallback.

`POST /comics/:name/speech-positions` validates (same bubble count and speakers, boxes inside the character image, minimum size), writes `panels.json`, clears only that panel's `accepted['6']` via `revisitPanel`, then redirects to the ordinary speech job, which re-renders the layer and composite from the saved bubbles with no Codex call. Moving a bubble also moves its tail; tail-only dragging is subtask 03. The minimum size floor is capped at a bubble's saved size so small default bubbles can be saved unchanged. PNG dimensions are read from the header because the routes are synchronous. Tests: `tools/comic/tests/editorSpeechPositions.test.ts`. Manual check (user-run server): drag/resize, confirm, compare the saved composite with the preview.

## Bubble/dialogue sync
`reconcileBubbles(panel, size, font)` (`tools/comic/stages/bubbles.ts`) matches saved bubbles to dialogue by speaker and order of appearance. Matched bubbles keep their box position and tail. Their boxes grow when the text no longer fits, with height increasing before width and both clamped to the panel. New speakers get the default placement, and bubbles without a line are dropped. Reconciliation runs in `ensureBubbles` before speech generation and in the speech position editor view, preview, and save. Panel Review saves dialogue and keeps the saved bubble placements for the Speech stage.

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
- The Character Sizes page lists configured heights and silhouettes. POSTing Generate or Regenerate starts one in-memory job that prepares and runs the request with the turnaround sheet. The progress page offers live output and Terminate. The job checks the turnaround and configuration before publishing, then thresholds the figure, trims it and saves it on transparency. The prompt sidecar records the generation prompt and inputs.
- Character Sizes discovers secondary characters from `panels[].characters[].character` in each comic's `panels.json`. New entries show Ailan's standing and sitting heights. Saving writes both heights and `secondary: true` to the existing size config. Saved secondary entries remain editable if their panel appearances are removed.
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
- `readMeasure` returns undefined if the file is corrupt or its character list differs from the panel's current measurable list. Re-saving a crop in the editor keeps `NN_measure.json`. Committing positions again recalculates the guide using the current crop scale.

## Pose Editor

Open **Pose Editor** from Image Creator and choose a measured location image.
Its collection shows saved poses and an **Add Pose** action. Choose one character
with standing and sitting silhouettes, a reference stance, and a layer. Drag the
silhouette, enter a name and description, and save. The preview uses Character
Measurement’s depth calculations and draws layers above the selected layer in
front of the character.

Saved secondary characters use Ailan's standing and sitting silhouettes at their
own heights. **Generate** prefers the character's turnaround. The default path is
`character/<slug>/<slug>-turnaround-v1.png` under the reference library. The
`turnaround` field in `character_sizes.json` can specify another library path.
If the turnaround is missing, **Generate** attaches reference images from
`character/secondary/<slug>/` and `character/<slug>/` up to the generation limit.
Measurement silhouettes are excluded from the artwork references.

Each background stores its poses in an adjacent `<image filename>.poses.json`
sidecar. Anchors use source-image pixels. A UUID identifies each pose, so reopening
a card and changing its name updates that record. Opening **Add Pose** starts a
new record, and resubmitting the same new-pose form keeps the original record.

**Generate** submits the current description, stance, position, and layer directly
with the background and character references. **Use Existing Pose Image as
Context** attaches the visible cutout when one exists. The current image stays
visible while the request runs. A usable transparent PNG replaces it as soon as
generation finishes. A failed request returns the submitted fields and the prior
cutout so the user can retry.

`poseGeneration.ts` publishes the PNG under `reference_images/location_poses/`
using a key derived from the background, pose UUID, and character. Generation
updates that PNG immediately. Dragging the cutout updates its anchor and size
in the preview using the same measurement controls as the silhouette. **Save
Pose** records the placement and layer in the background sidecar. Reopening
restores the saved placement and loads the same cutout. Route tests use a
recording generator and sample the composited pixels, including where the
background shows through and where the foreground layer covers the cutout.

## Measured render context (character_scale 06)
- `tools/comic/editor/characterGuide.ts`: with a committed `NN_measure.json`, `preparePlacement` writes `NN_character_<slug>_guide.png` (background + tinted silhouette of the character, dashed outlines for the others) and returns a prompt clause (box, px height, other boxes, guide role). `onepassPrompt` takes it as a trailing `placement` argument; the tweak prompt passes it too so tweaks keep the size.
- Gate: `jobs.characterJob` (onepass) calls `requireMeasured` → 409 pointing to Measure for measurable characters in unmeasured panels. Characters outside the sizes config render as before.
- `writeMeasure`/`removeMeasure` delete the panel's guide images. The character page shows the guide and "Placed at N px tall"; the reposition page draws the measured box (`data-rp-measured`).

## Prompt review for scene requests

Comic-wide generation rules can name an image or a folder under
`agent_docs/comic_notes/reference_images/`. The editor attaches the named image
or the image files directly inside the folder to character requests and sketch
generation. Backticks or quotes support paths containing spaces. The full-comic
preview identifies these images by attachment number alongside the cast
references. Character request instructions can also name library images or
folders for that request.

The docked character Prompt Review has **Full Prompt**, **Reference Images**, and
**Available Panel Images** tabs. The **Basis**, **Measurement**, **Character**, and **Object**
buttons show the corresponding attachment previews and fields. Hidden fields stay in the form
and keep their edits when switching slots or tabs. Available Panel Images lists optional images
the preparation step can attach.

With a committed placement, **Panel Basis Image** carries the saved placement PNG.
**Full Comic** shows the latest speech-free strip for continuity and publication.
In older workspaces, the character editor can still crop a basis from the latest
shared artwork or clean full background.
For a legacy measured character, **Character Measurement** shows that panel's placement
guide at the Panel Basis Image dimensions. It shows the selected character as a
filled silhouette and other measured characters as outlined boxes.
**Character Reference** and **Object Reference** each combine
multiple sources into one tiled PNG.
The prompt names the source for each tile in reading order. Preview sketches use the same
sheets and identify the tile for each character, expression, or object. The shared generation
launcher rejects requests with more than five listed attachments before launching Codex.
The editor lifecycle owns the temporary sheets. The regression tests are in
`tools/comic/tests/promptReview.test.ts` and `tools/comic/tests/editorFullSketch.test.ts`.

Single-character renders and tweaks return the complete edited panel. Scope
limits the edit to adding or revising the selected character. The Panel Basis
Image determines which other characters to retain, including their appearance,
pose, position and props. For a one-pass request without panel bounds, the
attached scene supplies the cast and a previous image can supply the selected
character's starting appearance. Measurement guides supply placement and scale,
and other panel images supply continuity. Characters absent from the basis stay
out of the request. Prompt review shows these instructions before generation.

Cast-bearing `/character` scene renders first show the **Review image prompt** page.
Generation begins with
**Generate reviewed image**. The prompt (comic rules and chosen visuals already resolved) and ordered
inputs you submit are what generation receives, unchanged. Editing and saving creates a new revision;
duplicate, stale or changed-source submissions are rejected, and a restart keeps the review pending
(never auto-submits). Cancel leaves published files untouched.
No-cast scene copies, reference crop selection, speech drawing/suggestions
and ordinary stitching stay mechanical or text-only with no review; unsupported stage-4 and browser sketch assembly
routes stay rejected. Code: `editor/characterPromptReview.ts`, `editor/jobs.ts`.

### Layer extraction requests

A layer extraction with prompt text starts a Codex job from the initial POST. The agent traces a mask within the selected rectangle and copies the original source pixels into a transparent PNG. Blank text extracts the entire rectangle mechanically. If the output fails a check, the job shows the details and offers **Generate correction**, which starts another extraction with those details in its prompt. Jobs and corrections live in memory. See [`background_layer_splitter.md`](background_layer_splitter.md) for the validation and storage workflow.

### CLI character stage review (stage 5)

`npm run comic` no longer generates stage-5 images directly. For each foreground mask (`mask-NN`), character layer (`render-NN`) and character-layer tweak (`tweak-NN`) the CLI first *prepares* a request (an agent writes the full prompt and ordered inputs; nothing is generated; the preparation call carries no `generates` hook), saves it to `comic_src/<comic>/cli-review/<key>.json`, and prints the review URL `http://127.0.0.1:<COMIC_EDITOR_PORT|4310>/cli-review/<comic>/<key>` plus the reminder to start `npm run comic:editor` yourself (the CLI never starts a server). That page shows the editable prompt, options, ordered input previews and an output path, and has Save (new revision) and Cancel but no Generate button. Back in the terminal: `y` submits the revision that was shown (an edit saved in the browser meanwhile changes the revision and is re-asked), `c` cancels and discards, anything else leaves the review pending. Changed input files are refreshed into a new revision and re-asked; changed `panels.json`/background/layer sources discard the pending review and prepare a new one. Rerunning the CLI resumes a pending review and never auto-submits. A submitted revision runs through the shared staging and PNG validation path. The comic rules are resolved into the prompt at preparation and the rules wrapper can inspect the staged PNG. Operation-specific checks run before publishing over the existing layer or mask. A corrective style redraw requires its own review. A tweak asks for the change text, edits a copy of the layer, and re-keys/composites after publication. Panels with no characters stay mechanical (no review, zero image runs). Code: `cliReview.ts`, `stages/character.ts`, `editor/actions.ts` route `/cli-review/...`; tests: `cliCharacterReview.test.ts`.

### CLI colour conversion, final-comic edits and Modify Finished Comic (plan 04b)

The same `cliReview.ts` lifecycle covers the remaining stitch-stage image runs. Each sketch panel's colour conversion is its own review (`color-NN`; inputs in order: the sketch, the room reference if any, then each character sheet). The next panel is not prepared until the previous one was submitted, so no conversion runs unseen. A final-comic tweak asks for the change text, prepares a request (`final-00`) against a copy of `comic_full.png`, and only an explicit `y` generates; the result is validated, then `comic_full.prev.png` is refreshed and `comic_full.png` replaced. Cancel/exit/restart leave `comic_full.png`, the previous image and approvals untouched and never generate; changed sources discard the pending review.

"Modify Finished Comic" no longer hands over an unrestricted session: its prompt allows text edits (`panels.json`) and request *preparation* only. For an image change the session writes `<comic>/modify-request.json` (`target` = existing PNG directly in the comic folder, full `prompt`, ordered `inputs`, `options`). On exit the application validates it, saves it as review `modify-00` (browser URL printed as for other CLI reviews), and generates only after explicit submission, publishing over the target after validation and keeping `<name>.prev.png`. Rerunning Modify Finished Comic resumes a pending review without a new session; a request file left by the `comic-edit` skill is picked up the same way. Downstream stages are never rebuilt or re-approved. The application cannot intercept image tool calls made inside an interactive session; the prompt forbids them and execution is the supported path. Panel text review, ordinary stitching, crop/resize and speech drawing stay mechanical (no image review). Code: `stages/stitch.ts`, `modifyComic.ts`, `mainMenu.ts`; tests: `cliStitchReview.test.ts`.

## Reviewed image output handoff

The editor and comic CLI use the configured `codex exec` session. In the observed Windows deployment, the npm `codex.cmd` shim resolves to 0.171.0. The built-in `image_gen.imagegen` tool gives the agent a saved local path when it can persist the result. The execution prompt tells the agent to copy that exact PNG unchanged to the application's staging path and leave the source in place. If the path is missing or inaccessible, the run stops without guessing a filename or making another image call. [Codex image tool](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/tool.rs) · [Output hint](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/artifact.rs)

For reviewed runs, the launcher uses `codex exec --json`. Its progress output and `.output.txt` log record the revision, method, exit code, CLI thread ID when available, and whether the destination exists. The `agentReport` field identifies what the agent says happened and can carry the original artifact path. This version of `exec --json` omits the built-in image event, so the application trusts the agent to use the reported tool result and cannot verify the tool call, original bytes, or tool-specific IDs independently. Raw subprocess output, including image bodies and credentials, is omitted from these reviewed-run summaries. [Codex exec event mapping](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs)

The editor and CLI distinguish agent-reported tool unavailability, explicit tool errors, missing output, staging read errors, invalid PNGs, and transfer failures. Without a recognized handoff report, the generation outcome is unknown even on exit zero. For an unavailable tool, check the editor process's `codex` resolution and run `codex features list` from the comic directory to check the configured image feature. For an agent-reported save failure, check access to the tool's returned path and the staging folder.

`reviewedImage.ts` reserves a directory under `logs/reviewed-images/` in the launch working directory for each revision. The directory reservation prevents a second launch of that revision, including across CLI processes. The application fully decodes the staged PNG, rechecks the review's inputs and context, then atomically transfers the original bytes to the reviewed scratch destination. Rule verdicts inspect readable PNGs. The regular flow still checks dimensions and transparency and manages candidate acceptance. When a held review offers generation again, its form uses a fresh revision.

### Retry a failed image save

Fix the write or access problem shown on the comic job's error page, then choose **Retry image save**. In the CLI, return to the operation that owns the pending review and choose **r** when offered. The pending CLI browser review also shows the save diagnosis and terminal instructions. The retry reads the retained PNG, checks its recorded digest, decodes it again, and uses the normal dimension, transparency and candidate flow. It makes zero calls to Codex. Any candidate acceptance still required by the operation happens in the usual review.

Each revision's `result.json` records the staging and scratch paths, available handoff evidence, and validation and save outcomes. The saved editor job or CLI review retains the original request and its inputs. A retry can use either the application's validated staging copy or a readable PNG reported by the agent after a copy failure under `$CODEX_HOME/generated_images/<CLI thread ID>/` (default Codex home is `~/.codex`). The app uses only the reported path for that thread and records its digest when the failure is handled. The agent report still supplies the link to the tool's actual result. The app can verify the file bytes it received and detect later changes.

Completed save failures survive an editor or CLI restart while the retained file remains accessible and the inputs and sources match the submitted review. If Codex exits unsuccessfully after reporting a copy, the app retains a readable staged PNG for explicit save recovery and records the nonzero exit. A failure to write the subprocess log or complete the text-only rules check produces a warning and preserves a valid handoff. Another save error keeps the reference for another attempt. The error screen offers discard if the retained file has disappeared or the review is stale. **Discard pending save** in the editor, or **c** in the CLI, removes the request's staged files and working copies. A revised CLI review discards the old revision's staged output. Successful transfer removes the staged copy. The revision record remains for diagnostics and launch deduplication, and the original Codex artifact stays in the tool's storage.

If the process stops before it records the handoff outcome, or the tool returns an inaccessible or unsupported reference, recovery may be unavailable. A failure during the operation's later image checks follows that operation's normal review or correction path. The project-level Layer Splitter and Character Sizes jobs use in-memory reviews and have a separate job lifecycle.

## Generated image review (character one-pass / tweak)
A reviewed one-pass or tweak generation is no longer published when it finishes. `generateCharacterPrompt` moves the result to the held name (`mismatchImageName`) and records `job.generated` (`characterGenerated.ts`); the job returns to `awaiting_prompt_review` (generation lock held) with the plan inputs kept, so Refresh Prompt / Generate Image can run again and replace the held image. The docked review shows a Previous/New toggle (both `data-zoom`) and Discard image, Accept image and, only when the size differs from the panel, Resize and Accept Image (`POST /jobs/:id/generated/{discard,accept,resize}` via `EditorJobs.settleGenerated`). Accept/Resize reuse `resolveOnepassMismatch` / `resolveTweakMismatch`, so the transparency and Render-phase checks run at accept time. Accept does not approve the character; Discard touches nothing but the held file.

## Legacy whole-strip character measurements

Returning to an earlier stage from the comic editor breadcrumbs moves the saved
navigation position and invalidates older generation requests. It preserves saved
artwork, editing state, and approvals. Advance with **Next** and explicitly regenerate
the stages that should pick up earlier edits. Background Generation requires a crop
and a recorded approval for every panel. A new crop clears its own background
approval. **Generate Full Background** restitches the crops. The legacy per-character
**Measure Characters** workflow owns its separate measurement artifacts.

Committing a panel's measurement (`commitMeasure`) calls `renderCharacterMeasurements`
(`editor/characterMeasurements.ts`), which rebuilds `character_measurements.png` from the
clean `full_background.png`, `full_background.json` panel rectangles and every panel's saved
`NN_measure.json`. Placements stay in panel pixels, are scaled to the saved rectangle and
clipped to it, so unrelated panels are never disturbed and a moved guide leaves clean
background. Nothing is written until the full background and layout exist.
Coverage: `tools/comic/tests/characterMeasurements.test.ts`.

## Panel Detail on the shared strip

A Panel Detail render asks for the selected panel in isolation. It uses the
committed placement PNG as the basis and asks the model to match the pose,
position, and scale visible in that image. The review and publication check
the placement digest. The editor
pastes the generated panel into a strip preview. If its dimensions differ
from the panel rectangle, the editor fits the image to that rectangle and
reports the generated and fitted sizes in the review. Fitting can change the
aspect ratio. **Accept image** saves the selected rectangle in
`full_detail.png`. The editor reads `all_characters.png` in legacy
workspaces and starts from `full_background.png` when there is no shared
detail. It uses `full_background.json` for placement and checks for stale
artwork before publishing. Saving an individual panel scene from the editor
or CLI also updates the strip. The Full Comic page displays the latest saved
detail by default.

Regenerating the full background moves saved detail to the new rectangles
and uses the new background for gutters and panels with no detail. A
background-only workspace still waits for Panel Detail before unlocking
Speech. Legacy conversion keeps the finished lettered strip and builds the
speech-free strip from unlettered artwork or a saved legacy detail strip.
Rerunning conversion preserves later edits to `full_detail.png`.

## Place Characters

Stage four opens the saved crop for the selected panel. The crop's source
identifies the pose collection, and the editor lists its saved poses that have
generated cutouts. Each checkbox adds or removes one cutout from the preview.
**Commit positions** saves the selected pose IDs and panel-pixel anchors in
`NN_character_placement.json` and writes `NN_character_placement.png`. Reopen
the panel to continue from the saved positions. Commit an empty selection to
use the saved background by itself, including at locations without any poses.
Next unlocks once every panel has a placement PNG.

**Anonymous characters** lists the generated standing and sitting pairs from
the library, even when the source has no saved poses or floor scale. Each
selection adds an independent placement with its own stance, scene layer,
pixel height and placement instructions. Drag the cutout to move it or drag
the top handle to resize it around its bottom-center anchor. The cutout can
grow taller or wider than the panel. The selected stance's original aspect
ratio determines the width. **In front of
everything** is available for every location.

The placement record's optional `anonymous` array stores each placement ID,
library identifier, stance, layer order, anchor, height and instructions.
The route resolves the artwork by library identifier and checks selected
image revisions before publishing. The placement PNG includes both kinds of
cutout in the shared layer order. Tests in `panelAnonymousPlacement.test.ts`
drive the preview controls and decode the PNG written by the placement route.

Panel Detail uses the committed composition for whole-panel generation even
when the panel description has no scripted cast. Saved poses can supply the
visible characters in that case. Anonymous placements add one instruction
per instance to the whole-panel prompt and one reference per selected stance
image to the character slot or sheet. Full Comic applies those instructions
to regenerated panels and uses saved artwork from kept panels for continuity.
Prompt review tracks the placement PNG, its JSON record and the original
stance images, including images bundled into a sheet. If a cutout disappears,
return to **Place Characters**, update or remove the placement and recommit.

The route tests in `anonymousPanelDetail.test.ts` and
`editorFullDetailSelection.test.ts` inspect the requests and reference pixels
and exercise stale review rejection.

`editor/panelPlacement.ts` translates the floor calibration and saved anchors
into panel pixels. The shared `/assets/measure.js` renderer recalculates a
cutout's size as its anchor moves, clips the preview to the panel, and draws
location layers between cutouts according to their saved depth order.
Drag saved poses and anonymous cutouts past a panel edge while part of the
cutout remains in frame. Off-panel anchors stay in panel-pixel coordinates
when saved and reopened. The commit uses the same crop, scale and depth over
the saved background and clips the artwork to the panel dimensions.
It prepares the placement PNG and positions together after rendering, so a
failed render leaves the previous commit in place.

## Full-comic detail panel selection

**Generate Character Detail** on the Full Comic page opens panel selection once
the full background exists. Panels being generated need a committed placement.
Panels with saved speech-free artwork can be kept. The selection
screen shows saved panel artwork, including detail stored only in the shared
strip. Character Detail approvals default to **Keep**. Other saved artwork
defaults to **Regenerate** when a placement exists. A panel with rendered lettering is fixed to
**Keep**, and a panel awaiting artwork is included for generation. A scripted
line or a transparent speech layer leaves a saved panel editable.

**Continue** submits the choices to `/full-detail/prepare`, which checks the
saved artwork, approvals and other comic inputs against the revision shown
on the selection screen. An all-Keep selection is valid. Opening the selection
screen reads the saved inputs and thumbnails without starting a generation job.

Whole-panel character reviews with committed placements show Background with
Characters, Background without Characters, Character, and Object reference
buttons. The first image guides position and scale; the clean background supports
repositioning, and panel descriptions determine poses. Existing pending reviews
retain their saved inputs; cancel and prepare again to use the updated references.

## Full-comic prompt review

`editor/fullDetailRequest.ts` builds the prompt from visual fields in
`panels.json` in row and column order. Kept panels get a continuity
instruction. The first reference fills the saved rectangles with committed
placement PNGs for generated panels and speech-free artwork for kept panels.
The prompt uses visible positions and scale as a guide, while panel descriptions
determine poses. The second reference is the clean full background, used when
repositioning characters. The optional cast and
scenery/object sheets deduplicate their references and arrange them in two
columns each. The prompt requests a complete speech-free page with characters
drawn into the reviewed background. It asks the model to match the original
framing and preserve scenery outside local interactions such as a contact
shadow or a compressed cushion.

The persisted review displays the ordered attachments and accepts edits to
the prompt. Submitting a changed prompt first saves a new review revision.
The job checks the workspace and image digests before forwarding the reviewed
text and images, and checks those digests again before publication. Placement
changes invalidate a pending request. It supplies no supplemental panel catalog.

On success, Full Comic shows the saved `full_detail.png`. The sidebar links
to the individual Character Generation views. The save fits the model output
to the fixed canvas and copies generated panel rectangles into the reviewed
page. Kept artwork, borders, and gutters retain the reviewed pixels. It saves
individual panel crops and marks the generated and regenerated panels
unapproved. Kept panels retain their approvals and lettered images.
A regenerated panel's old silent speech
composite is removed so it cannot mask the new scene.

`editor/fullDetailPublish.ts` stages the strip, panel files and status with
backups, then checks the review inputs again before replacing any saved files.
The editor rolls back a failed replacement and recovers interrupted saves on
startup. Choose panels again after a publication failure to submit a fresh
review against the current workspace.

## Lettered strip (`full_comic.png`)

`renderFullComic` (`stages/fullComic.ts`) draws balloons over the shared
speech-free strip, scaled from panel pixels to the rectangles in
`full_background.json`. Panels without saved balloons use default placement
in memory. `stagePanelSpeech` stages the result as `full_comic.png` beside
the panel's speech files when shared detail exists. Accept checks that the
artwork and layout still match the inputs used to render the strip.

## Modified background draft

The home-page **Create Modified Backgrounds** link opens `/modified-backgrounds`.
The location library picker supports multiple views and one set name. Input events
save the draft automatically; **Save draft** also works without JavaScript. Wait
for **Draft saved** before closing. The single active draft lives in
`background-set-draft.json` at the repository root and is read again on every
request, including after restarting the editor. Missing selected images remain
visible as unavailable so a library change does not silently discard selections.
Generation, review, and publishing are available in the same draft form.

### Per-view modified background review

The draft stores a global prompt and each view's prompt, previous-image choice, latest numbered preview, and approval. **Generate view** combines both prompts with geometry-preservation instructions. The original is the first edit input by default; **Use previous image as context** chooses the latest preview when present. Approved selected peer views are attached as decoration references. Regeneration clears only that view's approval. **Approve view** approves the saved preview without publishing over the source. Original and preview images appear together for visual geometry review.

Generation uses the existing Modify Image runner. Each generating view shows a
spinner and checks its progress every two seconds. Completion updates that
view's preview, status, and controls in place, preserving edits in the draft
form. A failure displays its message and re-enables **Generate view**.
Completion persists even if the page is closed. Restarted interrupted work
offers regeneration. `backgroundSet.test.ts` checks attachments, persistence,
and the page script's polling behavior. No separate heavy suite is configured.

### Publish modified backgrounds

**Publish All** requires a nonempty selection with every preview approved and no
pending generation. The server checks these conditions again on submission.
Set names use letters, numbers, underscores and hyphens. Each source publishes
beside its original folder as `<set>/<stem>_<set>.png`. Publication copies the
source scale (updating its source identifier), pose collection and available pose
cutout artwork. Library discovery reads the new files on the next request.

All images and metadata are prepared and staged before replacement. Matching
files are overwritten. A replacement failure may leave part of the set updated;
the saved approvals remain, and retry republishes the entire selection. Only a
successful complete publication clears the draft. Tests in `backgroundSet.test.ts`
exercise approval gating, separate source folders, replacement, metadata and
cutout copying, discovery, failure retention and retry without a running server.
