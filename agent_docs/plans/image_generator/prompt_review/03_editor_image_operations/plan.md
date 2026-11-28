---
status: Done
subtask_of: plans/image_generator/prompt_review/plan.md
plan_order:
  - plans/image_generator/prompt_review/03_editor_image_operations/03a_candidate_region_and_seams.md
  - plans/image_generator/prompt_review/03_editor_image_operations/03b_scene_and_sketch_requests.md
  - plans/image_generator/prompt_review/03_editor_image_operations/03c_project_layer_extraction.md
  - plans/image_generator/prompt_review/03_editor_image_operations/03d_project_measure_silhouettes.md
---

# Review remaining editor image operations

## Goal
Users receive the same exact-prompt review for region edits, seam fixes, sketches, and project reference image operations.

## Context
Depends on `01_resolved_character_review.md`. Inventory `editor/jobs.ts`, `editor/tweak.ts`, `editor/imageActions.ts`, `editor/layerJobs.ts`, `editor/layerExtract.ts`, `editor/characterSizes.ts`, and the sketch/stitch stage helpers. Background crop, blur, compositing, and speech drawing are mechanical today; do not introduce generation to those paths.

## Requirements
1. Integrate every remaining editor image-generation action, including region edits, seam fixes, preview/full-comic sketches, layer extraction, and generated character reference/silhouette images where supported.
2. Review actual cropped edit inputs, guides/masks, context images and final preservation/output instructions after preparation. Multi-image operations review each distinct image call; no later unseen generated prompt may execute under an earlier approval.
3. User prompt/input corrections reach the generation agent unchanged. Cancelling review makes no image call and preserves published files.
4. Changed retries and follow-ups return to review. Refresh/restart cannot auto-submit pending requests; stale or missing temporary inputs demand re-preparation and review.
5. Preserve mechanical operations without unnecessary image-generation review. Preparation runs instruct the agent to return a fully specified request and stop; application routes must not start a generation run before submission. Reuse the existing Codex image AI rather than introducing capability isolation or a replacement provider.

## Implementation Plan
Create an operation inventory mapping each active editor route to its image boundary or mechanical/text-only classification. Adapt remaining generation routes to the shared lifecycle and retain correct return navigation for comic and project-level tools. Split this subtask further before implementation if the inventory exceeds one engineer day, keeping each child a visible operation group with its own behavior tests.

## Testing Plan
For each inventoried image action, invoke its real action handler using fixture images and a recording Codex launcher; observe preparation and review with zero generation runs, then submit edited values and observe the exact request. Test cancel, changed retry, refresh/restart, missing inputs and stale submission for each operation family. For region/seam operations inspect preview bytes/dimensions against prepared crops and recorded generation-run inputs. Exercise a multi-panel sketch and confirm each call has its own reviewed prompt. Exercise representative mechanical actions and confirm no image call or new review gate.

## Verification Plan
Run focused review integration tests and existing affected region, sketch, layer extraction, character-size and stitch tests, plus `npm run comic:editor:check`. Record coverage per operation in the inventory; source-text searches alone do not verify the gate.

## Operation inventory and implementation children

The [operation inventory](../editor_operations_inventory.md) records active routes, generation boundaries, mechanical/text-only exclusions and planned behavior coverage from the working tree on 2026-11-21. The scope exceeds one engineer day, so implementation is split into these visible operation groups, in order:

1. [Candidate edits, regions and seam fixes](03a_candidate_region_and_seams.md).
2. [Scene renders and per-call preview sketches](03b_scene_and_sketch_requests.md).
3. [Project layer extraction and corrective attempts](03c_project_layer_extraction.md).
4. [Project measurement silhouettes](03d_project_measure_silhouettes.md).

Each child includes its own action-to-launcher behavior tests and mechanical regression checks. This plan is Ready for Review for the completed large-task breakdown: the inventory, child plans and execution order are ready for review. Implementation and behavior verification remain pending in the four Not Started children; this status does not claim the overall goal is implemented. No generation routes were changed or behavior tests run in this planning phase.
