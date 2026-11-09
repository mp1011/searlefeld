---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/background_layer_splitter/plan.md
---

# Extract Layer via Image Generator with Validation and Retry

## Goal
Pressing "Extract" produces a transparent PNG the size of the source image containing only the selected object, saved as a layer with its metadata; the user sees success or a clear error.

## Context
- Reuse the existing Codex pipeline (`tools/comic/codex.ts`, job pattern in `jobs.ts` `runTweak()`, prompt builders in `tweak.ts`). Result redirects to `/jobs/<id>` like other actions.
- Depends on subtask 01 (form/POST).
- Decision from user: when mechanical checks fail, retry the generator up to twice more with a dedicated corrective prompt that names the failed checks; after three failed attempts, surface the error to the user and save nothing.
- Save to `agent_docs/comic_notes/reference_images/location_layers/`; image and JSON share a folder and basename, differing only by extension. JSON records source image (relative path), layer name, layer order, region, prompt, created time. One folder per source is acceptable if the pair rule holds.

## Requirements
1. Prompt asks for a same-size PNG, fully transparent outside the rectangle, and inside it the object (per the user prompt) with surrounding pixels erased.
2. Mechanical checks on each result: same dimensions as source; not fully transparent; fully transparent outside the region; when composited over the source, nearly pixel-identical (tolerance as named constants, default: >=98% of opaque pixels within a per-channel difference of 8).
3. Up to 3 attempts total; attempts 2 and 3 use a dedicated retry prompt listing failed checks.
4. On success, write PNG + JSON atomically; on 3 failures show which checks failed and write no layer.
5. Layer names are unique per source; collisions are rejected.

## Implementation Plan
Pure module `layerChecks.ts` (sharp-based) returning per-check results; `layerExtract.ts` orchestrating attempts with an injected Codex; job wiring in editor.

## Testing Plan
- Checks module with sharp-built fixtures: each check passes on a good image and fails on (wrong size, all-transparent, pixels outside region, recolored object).
- Orchestrator with stub Codex: good first result -> one call, files saved; bad then good -> two calls, second prompt mentions failed check; three bad -> three calls, error surfaced, no files.
- JSON/PNG pair has identical basename and correct fields.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`; user runs one real extraction in the editor.
