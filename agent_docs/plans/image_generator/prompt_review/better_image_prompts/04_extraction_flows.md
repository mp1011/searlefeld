---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Template-based prompts for character and layer extraction

## Goal
When a user extracts a character or a background layer, the review page shows the template prompt with the Extraction section and a transparent-background Output, and none of the scene-drawing sections.

## Context
Parent: `plan.md`; depends on 02. Flows: character extraction (`prepareExtraction` in `extractCharacter.ts`, via `characterPromptReview.ts`) and layer extraction (`layerJobs.ts` and `layerExtract.ts`, which have their own preparation call and review view).

## Requirements
1. Both flows render the template with only the sections tagged for extract or layer, plus General Instructions and Output (fully transparent background).
2. Layer extraction uses the shared renderer and request type, and its review page uses the single-textarea view.
3. The extraction subject (character name or layer label) comes from code. The preparation agent writes nothing except User Instruction, when there is one.

## Implementation Plan
Add the subject and the transparent output to the shared request. Move `layerJobs.ts` off its own instructions string and onto the renderer.

## Testing Plan
- Preparing a character extraction shows a prompt with Extraction and a transparent Output, and no Composition section. Submitting sends exactly that prompt.
- Preparing a layer extraction shows the same shape on the layer splitter's review page. Edits to the textarea reach the generation run unchanged, and cancelling makes no generation call.

## Verification Plan
`npm test` passes. Extract a character and a layer in the editor and inspect both review pages.
