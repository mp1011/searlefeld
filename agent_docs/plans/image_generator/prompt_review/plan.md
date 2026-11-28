---
status: Done
plan_order:
  - plans/image_generator/prompt_review/01_resolved_character_review.md
  - plans/image_generator/prompt_review/02_character_revisions_and_extraction/plan.md
  - plans/image_generator/prompt_review/03_editor_image_operations/plan.md
  - plans/image_generator/prompt_review/04_cli_and_boundary_completion/plan.md
---

# GOAL
Require user review of fully resolved prompts before any image generation begins.

Image instructions can get lost or become ambiguous as an agent interprets a request. The user must be able to inspect and edit the actual image-generation prompt and verify its input images before submitting it for generation.

# SCOPE

Apply a shared review mechanism to every image-generation operation, including initial renders, character and candidate tweaks, extracted-character tweaks, extraction, region edits, seam fixes, and any other entry point that invokes image generation.

# REQUIRED FLOW

1. **Prepare:** Resolve the request into the complete prompt that will be submitted to image generation. Resolve image references to absolute paths and label each image's role, such as edit target, character identity reference, prop reference, or placement guide. For example, replace "Panel 1" with the appropriate image from Panel 1 of the current comic. Surface missing or ambiguous references for user resolution instead of silently treating a guess as settled.
2. **Review:** Show the entire editable prompt and previews of all referenced input images before generation begins. Include the edit target, requested changes, reference paths and roles, preservation instructions, and output requirements and destination as applicable. Allow the user to correct the prompt and referenced inputs.
3. **Generate:** Invoke image generation only after the user explicitly submits the reviewed prompt. Use the exact reviewed prompt and image inputs; do not silently rewrite the prompt, add visual instructions, or substitute inputs afterward.
4. **Repeat:** Any retry or follow-up that changes the prompt or image inputs must return to review before generation.

Use the existing Codex launcher and configured image AI. First ask the agent to fully specify the image prompt and input list and stop. Display that prepared result for user review. Only explicit submission starts a second agent run, instructed to use the reviewed values with its existing image-generation capability. Showing the initial outer instruction instead of the agent's prepared result is insufficient. Preparation instructions must explicitly prohibit image generation.

The application enforces the separation between preparation, pending review and generation. This change does not require a new provider, direct image API, internal tool interception, or OS-level removal of image capabilities from the preparation agent. The agent remains responsible for following its preparation and execution instructions.

# ACCEPTANCE CRITERIA

- Every image-generation entry point requires explicit user submission of the fully resolved prompt before an image-generation call occurs.
- A cross-panel request such as "match Panel 1" shows the resolved absolute image path, its role, and its preview from the current comic; missing or ambiguous references must be resolved before submission.
- User edits to the prompt and input selection are reflected exactly in the subsequent image-generation request.
- Cancelling review causes no image-generation call.
- Changed prompts or inputs on retries and follow-ups require renewed review.
- Verification exercises these observable behaviors across the supported entry points, rather than relying only on prompt-string assertions.

# CONTEXT

`example_prompt.txt` in this folder contains the motivating character-tweak prompt and partial agent response. It mixes initial-generation instructions with a revision request and refers to "Panel 1" without supplying a specific reference image. Tweak is a motivating example; the review requirement applies to all image generation.

This plan records the agreed scope only. Implementation is separate work.

## Implementation subtasks

Execute in this order. The parent's Ready for Review status records the completed planning breakdown; implementation and observable boundary checks remain tracked in the child plans.

1. [Resolved character render review and shared generation boundary](01_resolved_character_review.md).
2. [Character revisions and extraction](02_character_revisions_and_extraction/plan.md).
3. [Remaining editor image operations](03_editor_image_operations/plan.md).
4. [CLI, interactive workflows, and boundary completion](04_cli_and_boundary_completion/plan.md).

Every subtask includes its own observable behavior tests. Subtask 3 may require further breakdown after enumerating active operations. Review the agent's fully prepared prompt and inputs, then bind the generation run to the submitted revision. Record preparation and generation separately; tests must verify application sequencing and the submitted payload without claiming visibility into internal image-tool calls.

## Planning handoff — 2026-11-21

The parent is a large composite task under `high_trust/do-work-yolo.md`, so this invocation follows `high_trust/task-breakdown.md` and stops at the planning handoff. Existing child plans already supply the required implementation breakdown; no duplicate plans are needed.

Execution order after review of the plans:

1. Review the implementation and recorded verification in 01; its Ready for Review status does not mean user acceptance.
2. Implement 02a, then 02b, then 02c under the character revisions parent.
3. Implement 03a, then 03b, then 03c, then 03d under the editor operations parent, updating its operation inventory with runtime evidence.
4. Implement 04a, then 04b, then 04c under the CLI/boundary parent. Establish 04c's execution contract during 04a; finish enforcement and the cross-entry-point audit only after the editor integrations.

The next unimplemented leaf is [02a: character tweaks](02_character_revisions_and_extraction/02a_character_tweaks.md). The Ready for Review statuses on this parent and on 02, 03 and 04 describe completed breakdowns, not completed image-generation gating. Implementation and observable boundary checks remain outstanding in the leaf plans.

Workflow tracking for this invocation: scope review complete; existing child-plan and dependency review complete; planning handoff recorded. TaskCreate/TaskUpdate tools are unavailable. No application code, artwork, or plan status was changed, and no implementation tests were run during this planning-only invocation. The lifecycle test results recorded in 01 belong to that earlier implementation, not this run.

## Planning status correction — 2026-11-21

The previous invocation completed the large-task planning handoff but incorrectly retained In Progress. Corrected the parent to Ready for Review using the plan-status tool so the completed breakdown can be reviewed. This correction does not mark the implementation complete or change child statuses. Verified the existing child plans and execution order; no application tests are needed for this documentation-only correction.
