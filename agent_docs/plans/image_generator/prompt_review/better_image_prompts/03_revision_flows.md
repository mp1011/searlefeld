---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Template-based prompts for character and candidate revisions

## Goal
When a user asks for a revision, such as "the game consoles need to match Panel 1", the review page shows the template prompt with a Revision section and the user's request under User Instruction, restated with the reference resolved. The Panel 1 image appears as an attached input. The request no longer mixes first-render instructions with the revision.

## Context
Parent: `plan.md`; depends on 02. Flows: character tweak (`prepareTweak` in `characterTweak.ts`, plus the onepass-with-tweak path in `characterOnepass.ts`), candidate tweak (`prepareCandidateTweak` in `characterPromptReview.ts`), the candidate speech flow (`candidateReview.ts`), and scene requests (`prepareCharacterScene` in `characterScene.ts`). `../example_prompt.txt` is the motivating case: it wraps the revision as "a JSON string describing only the wanted visual result" and leaves "Panel 1" unresolved.

## Requirements
1. These flows render the template with the Revision section. The previous image is attached with the role "previous image".
2. The user's request goes under User Instruction as plain text. The preparation agent adds a restatement with every reference resolved, or adds an `unresolved` question. Nothing is wrapped in JSON inside the prompt.
3. A cross-panel reference ("match Panel 1") results in that panel's image being moved from `available` to `attach`, with a panel role and a preview on the review page. If it is ambiguous, submission is blocked until the user resolves it.
4. The precedence line makes the User Instruction override the panel description wherever they conflict.

## Implementation Plan
Map each flow's existing plan onto the shared request from 02, remove their hand-built prose, and keep their finish and publish behaviour unchanged.

## Testing Plan
- A character tweak with the instruction "match Panel 1" and a fake preparation agent that resolves it produces a review where the Panel 1 image is under `attach` with a panel role, and the prompt has Revision and User Instruction sections. When the agent leaves the reference unresolved, the submit control is disabled.
- A candidate tweak and a scene request each show the template prompt with the previous image attached. Submitting sends exactly the reviewed prompt and inputs.
- The speech flow still publishes as before after review.

## Verification Plan
`npm test` passes. In the editor, repeat the `example_prompt.txt` tweak on 002_paperclips panel 2 and confirm the review page shows the resolved Panel 1 reference.
