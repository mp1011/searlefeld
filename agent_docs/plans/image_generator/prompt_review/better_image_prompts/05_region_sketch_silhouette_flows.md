---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Template-based prompts for region edits, seams, sketches, stitch previews and silhouettes

## Goal
The remaining editor operations (region edit, seam fix, sketch, stitch preview and measurement silhouettes) show the template prompt in review, so every editor image request looks the same.

## Context
Parent: `plan.md`; depends on 02. Flows: `region` and `seams` in `candidateReview.ts`; `sketch` and stitch `preview` in `characterPromptReview.ts` (`prepareSketchPlan`); silhouettes in `characterSizes.ts`, which has its own preparation call and review view. `template.md` covers region but not sketch, stitch preview or silhouette; this subtask adds those sections to it.

## Requirements
1. Region edit and seam fix use the Region section: the mask and area are attached, and pixels outside the area are preserved.
2. Sketch, stitch preview and silhouette get their own template sections, added to `template.md` and to the renderer, with operation tags.
3. `characterSizes.ts` uses the shared renderer, request type and single-textarea review.
4. Flows that allow no inputs (sketch) still do.

## Implementation Plan
Extend the operation set in the shared request and map each flow onto it, keeping each flow's finish behaviour.

## Testing Plan
- For each flow, preparing with a fake agent shows a review prompt containing that flow's section and no unrelated ones. Submitting sends exactly the reviewed prompt and inputs, and cancelling makes no generation call.
- A sketch request with no inputs can still be prepared and submitted.

## Verification Plan
`npm test` passes. Exercise a region edit, a seam fix, a sketch and a silhouette in the editor.
