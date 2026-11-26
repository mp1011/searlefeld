---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Template-based prompts for CLI and interactive workflows

## Goal
Image requests started from the CLI (`tools/comic/cli.ts` stages and `cliReview.ts`) show the same template prompt in their review page and terminal confirmation as editor requests do.

## Context
Parent: `plan.md`; depends on 02–05. `cliReview.ts` builds its own instructions string with the `03_image_gen.md` preamble and persists pending requests in `<comic>/cli-review/<key>.json`. Callers include `stages/character.ts` and `stages/stitch.ts`.

## Requirements
1. CLI operations build the shared request and render the template. Their pending JSON stores the structured inputs (`attach` and `available`).
2. The CLI review page uses the single-textarea view. Terminal confirmation submits exactly the reviewed revision.
3. No CLI path refers to `03_image_gen.md` in an image prompt.
4. Pending requests saved in the old format are rejected with a message to prepare again. They are not silently migrated.

## Implementation Plan
Map each `CliOperation` onto the shared request and replace the instructions preamble with the renderer.

## Testing Plan
- A CLI character render with a fake Codex writes a pending request whose prompt follows the template, with structured inputs. Confirming sends exactly that prompt and those inputs.
- An old-format pending file produces the re-prepare message and no generation call.

## Verification Plan
`npm test` passes. Run a CLI character stage on a test comic and confirm the review page shows the template.
