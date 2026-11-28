# Background Layer Splitter

A page in the local comic editor (`/layer-splitter`, linked from the editor index) that cuts objects out of a location background image into transparent, same-size PNG **layers**. Each layer records which source image it came from and a depth **order**, so a later compositor can stack objects in front of or behind characters. The background image itself is order 0; extracted layers are order 1 or higher.

Plan: `agent_docs/plans/image_generator/image_generator_phase_3/background_layer_splitter/plan.md`. The editor itself is described in [`local_comic_editor.md`](local_comic_editor.md). The server is user-managed; agents never start it.

## Reading the layer data

### Where it lives

```
agent_docs/comic_notes/reference_images/
  location/                          <- source backgrounds (never modified)
    apartment/door_open.png
  location_layers/                   <- extracted layers
    apartment/door_open/             <- one folder per source image: source path minus extension
      couch.png                      <- full-size transparent layer
      couch.json                     <- its metadata
      table.png
      table.json
```

- The folder is `location_layers/` + the source's path under `location/` with the extension dropped (`apartment/door_open.png` -> `location_layers/apartment/door_open/`).
- A layer is a **pair**: `<slug>.png` and `<slug>.json` share a basename and differ only by extension. Renaming a layer edits the JSON `name` only; the basename (slug) never changes.
- The slug is the name lowercased with runs of non-alphanumerics collapsed to `-` (`"Side Table!"` -> `side-table`). Valid slugs match `^[a-z0-9]+(-[a-z0-9]+)*$`.
- Names are unique per source image, compared case-insensitively.

### JSON schema

```json
{
  "source": "apartment/door_open.png",
  "name": "couch",
  "order": 3,
  "region": { "x": 10, "y": 705, "width": 1525, "height": 319 },
  "prompt": "keep the couch and the round side table only",
  "created": "2026-11-09T01:48:46.509Z"
}
```

| Field | Meaning |
|---|---|
| `source` | Path of the original image relative to `reference_images/location/`, forward slashes. |
| `name` | Human-readable layer name (the JSON is the source of truth; the slug is only the filename). |
| `order` | Integer >= 1. Higher means nearer the viewer (drawn later). 0 is the background. Ties are allowed. |
| `region` | The rectangle the user selected, in **source-image pixels**, top-left origin. The layer is fully transparent outside it. |
| `prompt` | The user's description of what to keep. An empty string records a literal rectangle extraction. |
| `created` | ISO-8601 UTC timestamp of the extraction. |

### Pixel format

The PNG has an alpha channel and exactly the **same width and height as the source**, so a layer lines up with the source and with every other layer of that source at (0, 0). Compositing is just "draw layers over the background in ascending `order`". There is nothing to crop or offset; `region` is only a bounding hint for where the object is.

### Reading it in code

Use `listLayers(root, source)` from `tools/comic/editor/layerStore.ts`. It returns `LayerInfo[]` (the JSON fields plus `slug` and `image`, the PNG path relative to `reference_images/`), sorted by `order` then `name`. It skips any JSON whose PNG is missing, whose slug is invalid, or whose `source` does not match, and corrupt JSON, so results are always usable pairs.

Without the editor code, a consumer only needs to: list `*.json` in the source's folder, parse each, and load the `.png` beside it; then sort by `order`.

Do not hand-edit these files. Use the splitter page (or `updateLayer` / `deleteLayer` in `layerStore.ts`) so the pair rule and name uniqueness stay intact.

## How an extraction works

1. The user picks a source (dropdown of every image under `location/`), drags a rectangle (or types it in source pixels), and enters a name, an order (>= 1) and a prompt. `parseSplitRequest` in `layerSplitterView.ts` validates the form.
2. `POST /layer-splitter` starts a job (`LayerJobs` in `layerJobs.ts`; in memory, one running at a time). A progress page with live agent output and Terminate follows the same pattern as other editor jobs.
3. With a blank prompt, `extractLiteralLayer` copies the entire rectangle into a same-size transparent PNG without an agent. With a description, `LayerJobs` sends one extraction request directly to Codex. The prompt supplies the source path, dimensions, rectangle and scratch destination. The agent inspects the source, traces a mask and copies the selected pixels at their original coordinates. The prompt includes the user's text as a JSON string with the sole purpose of identifying what to keep.
4. `layerFailures` requires a readable PNG with an alpha channel and runs the pixel checks in `layerChecks.ts`.

   | Check | Passes when |
   |---|---|
   | `size` | Same pixel dimensions as the source. Reported alone when it fails, since the others need matching sizes. |
   | `not-empty` | At least one non-transparent pixel. |
   | `transparent-outside` | Every pixel outside `region` has alpha 0 (`OUTSIDE_ALPHA_MAX`). |
   | `matches-source` | At least 98% (`MATCH_FRACTION`) of visible pixels stay within 8 per channel (`CHANNEL_TOLERANCE`) of the source after alpha-weighting, i.e. the layer superimposed on the source is nearly pixel-identical. |

5. When a check fails, the job shows the failures and offers **Generate correction**. That action runs the same extraction with the previous check details in the prompt. Each attempt uses its own scratch folder under `tmp/layer-splitter/`. The job removes that folder after the attempt and keeps the Codex logs.
6. Before publishing, the job checks for termination, changes to the source image, and a name collision. A successful job writes the validated PNG and its JSON metadata to the layer folder.

## Managing layers

The splitter page lists the selected source's layers with outlines drawn over the image, a Layer / Original / Layer + Original view toggle, and per-layer rename, reorder and delete (delete asks for confirmation and removes both files). Routes are in `tools/comic/editor/actions.ts`; edits and deletes live in `layerStore.ts`.

## Code map (`tools/comic/editor/`)

| File | Role |
|---|---|
| `layerSplitterView.ts` | Page HTML, region-selection script, `parseSplitRequest`, `LOCATION_DIR`. |
| `layerExtract.ts` | Paths and slugs, prompts, `extractLiteralLayer`, `layerFailures`, `LayerRecord`, `LAYERS_DIR`. |
| `layerChecks.ts` | `checkLayer` and its tolerances. |
| `layerJobs.ts` | In-memory job runner and progress/result views. |
| `layerStore.ts` | `listLayers`, `updateLayer`, `deleteLayer`. |
| `layerListView.ts` | Layer list, outlines and delete confirmation. |

Tests include `tools/comic/tests/layerReview.test.ts`, `layerExtract.test.ts`, `layerStore.test.ts`, and `editorLayerSplitter.test.ts`.

## Manual background crop (Background stage)
- Stage 4 shows a location-reference `<select>` plus an aspect-locked drag rectangle (`editor/backgroundCrop.ts`, pure maths in `editor/cropMath.ts`, shared with the browser via `ASPECT_MATH` source text and the `data-aspect` attribute on `.region-editor`).
- `POST /comics/<name>/crop` is handled by the async `routeCropAction` (sharp is async, `routeActions` is sync); `server.ts` tries it first. Valid input writes `NN_background.json` (`{source, region, blur}`; `blur` is kept when the source is unchanged) and re-renders `NN_background.png` at the panel size; any invalid input returns 400 and writes nothing. A previously approved background is revisited (approval dropped).
- Reopening the stage preselects the saved source/rectangle (else the panel's `background.reference`).
