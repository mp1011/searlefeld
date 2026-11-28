---
status: Done
subtask_of: plans/image_generator/prompt_review/02_character_revisions_and_extraction/plan.md
---

# Review character scene renders and candidate tweaks

## Goal
Users review scene-render and held-character-candidate revision prompts before generation while keeping output acceptance separate.

## Context
`editor/characterScene.ts` stages full scenes; `jobs.ts` holds them for acceptance. `tweak`, `runTweak` and `tweakExisting` manage a separate candidate lifecycle. `withGenerationRules` can request extra generation. Depends on 02a and 02b. Speech, region edits and seam fixes belong to parent subtask 03.

## Requirements
1. Route full character scenes, held character-candidate tweaks and existing-scene character tweaks through preparation/submission
2. Show actual edit target, held previous candidate, approved scene where used, background, references, rules and destination
3. Preserve existing held candidate on cancellation, preparation failure and failed generation
4. Keep prompt approval distinct from candidate acceptance
5. Every changed follow-up and rule/size correction generation requires a new review.

## Implementation Plan
Extend shared review dispatch to staged scene output and candidate replacement without discarding previous candidate state. Prepare retained inputs before agent preparation. Publish or replace candidate only after successful submitted generation and validation. Carry retry/cancel return state explicitly; preserve mechanical empty-cast scene copies. Prevent rule wrappers from generating outside review.

## Testing Plan
Parameterize route-to-recording-launcher tests across scene render, held candidate tweak and existing-scene tweak. Assert zero generation calls before submit, exact edited artifact, working replacement previews, stale/duplicate rejection and persisted restart behavior. Snapshot held candidate and approved/downstream bytes on cancel/failure. Force a failed rule check and size repair: observe another review before the second generation. Verify final output acceptance and mechanical empty-cast behavior.

## Verification Plan
Run focused prompt-review, scene/editor candidate and acceptance tests, then `npx vitest run tools/comic/tests` and `npm run comic:editor:check`. No server or real model/image call.
