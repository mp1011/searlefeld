---
status: Done
subtask_of: plans/image_generator/prompt_review/plan.md
plan_order:
  - plans/image_generator/prompt_review/02_character_revisions_and_extraction/02a_character_tweaks.md
  - plans/image_generator/prompt_review/02_character_revisions_and_extraction/02b_character_extraction.md
  - plans/image_generator/prompt_review/02_character_revisions_and_extraction/02c_character_scenes_and_candidates.md
---

# Review character revisions and extraction

## Goal
Users review exact prompts and inputs before tweaking characters, tweaking candidates, or extracting characters, including every changed retry.

## Context
Depends on `01_resolved_character_review.md`. Relevant paths include `editor/characterTweak.ts`, `editor/extractCharacter.ts`, `editor/characterScene.ts`, `editor/jobs.ts`, and `editor/characterStore.ts`. Use its shared agent-preparation, review and generation lifecycle with the existing Codex image AI. Review the agent's prepared result, not the initial outer instruction.

## Requirements
1. Route character tweaks, extracted-character tweaks, scene renders, candidate tweaks, and character extraction through preparation and explicit submission.
2. Show the actual edit target, previous candidate where used, identity/prop/placement references and roles, requested changes, preservation instructions, transparency/size requirements, and destination.
3. Resolve revision instructions such as “consoles need to match Panel 1” before review. Let users correct inputs and full prompt without silently restoring initial-generation directions afterward.
4. Every retry or follow-up with changed prompt, inputs, or options returns to review, including automatic size/rule repair generations. Mechanical resize/accept operations remain mechanical.
5. Cancel preserves approved images and any existing candidate. Preparation must not discard extraction, invalidate downstream work, or publish changes before submission.

## Implementation Plan
Integrate each character revision/extraction operation with the shared prepared-request lifecycle. Move rule and mismatch correction requests into preparation. Preserve existing candidate review, acceptance, and stage transitions after generation; distinguish prompt review from output acceptance in the interface.

## Testing Plan
Parameterize action-to-launcher tests over every supported character revision/extraction path. Observe zero generation runs until submission and exact edited payloads afterward. For a failed generation and rule/size repair requiring regeneration, observe a new review before a second call. Cancel tweaks/extractions and compare approved artwork, held candidate and downstream records to their pre-review values. Reject stale inputs and test reference replacement with a preview of the replacement.

## Verification Plan
Run focused review tests and affected character tweak/extraction/onepass/acceptance tests, plus `npm run comic:editor:check`. Use a recording Codex launcher and temporary fixture files; no real image generation or server startup.

## Research and execution breakdown

Exploration on 2026-11-21 found three distinct publication lifecycles: direct character tweaks (including extracted-image overlay rebuilds), direct extraction with character-record changes, and staged scene/candidate replacement. The existing shared prompt review assumes a one-pass plan and publisher. Candidate cancellation must also restore output-review state rather than discard its held image. This composite scope is routed through the do-work-yolo large-task breakdown workflow; implementation is deferred to the child plans.

Execute in this order, with observable review, retry and cancellation coverage included in each:

1. [One-pass and extracted character tweaks](02a_character_tweaks.md): generalize review dispatch through a user-visible revision flow.
2. [Character extraction](02b_character_extraction.md): retain extraction inputs and defer image/record publication until submission.
3. [Character scenes and candidate tweaks](02c_character_scenes_and_candidates.md): integrate held output state and rule/correction follow-ups.

The breakdown is complete and ready for review. Implementation of this plan's goal remains pending in the three Not Started children; Ready for Review records completion of the routed breakdown, not completion of the generation behavior. Non-character candidate operations remain in subtask 03. No implementation or behavioral tests were run during breakdown. TaskCreate/TaskUpdate tools are unavailable; clarity review, exploration and child-plan creation are recorded here instead.
