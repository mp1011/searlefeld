---
status: Ready for Review
subtask_of: plans/image_generator/reliable_image_output_handoff.md
---

# Establish the reviewed image return contract

## Goal

A reviewed generation run uses the configured Codex image capability's supported result handoff. When no supported capability or output can be verified, the run reports the evidence available and what the operator can check.

## Context

The production editor and CLI use the same default `createCodex()` and wrapper. The parent plan's Research section records the Windows npm launcher, effective feature and matching session rollouts, including the exact artifact evidence behind the failed save.

## Requirements

1. Identify the binary, version, effective image capability and return format for the actual noninteractive launch configuration using local help, session capabilities and existing traces or fixtures. Consult official documentation if local evidence is insufficient. Use no image call for discovery.
2. Implement the smallest supported handoff in the launcher or an adjacent adapter. For an agent-side save, instruct it to use the exact artifact, bytes or retrieval handle produced by the actual tool result, save the PNG mechanically and stop when the result cannot be saved. Explain the agent/tool trust boundary in the editor docs.
3. Report unavailable capability, explicit tool failure and unknown outcome at the confidence supported by the integration. Carry only metadata the integration actually supplies. Record revision, method and available identifiers without logging image bodies or credentials.
4. Preserve the configured AI/provider and existing review values. Provide a concrete blocker if the configured session lacks a supported result handoff.

## Implementation Plan

Inspect the production launch environment and the evidence behind historical successful saves. Prefer a documented local artifact contract when supported. If the CLI delegates saving to the agent, update the shared execution instructions and define the structured evidence consumed by the next subtask, including its provenance and retryable artifact reference if available. Keep the existing generation entry points and leave the candidate decision to the editor.

## Testing Plan

Exercise the same launcher/adapter with an isolated subprocess fixture for each supported result and failure form. Observe the exact reviewed prompt, ordered attachments and options at launch. Verify that successful exit and final prose alone supply no tool or artifact evidence, and that a missing-payload transcript triggers neither a guessed path nor a second launch. Inspect the user-facing diagnosis for unavailable capability or explicit failure when the fixture can prove it.

## Verification Plan

Run focused launcher and handoff tests and `npm run comic:editor:check`. Record the observed production contract, evidence provenance and any verification limits in the parent and editor docs. Use fixture output for exercising the adapter.

## Verification

The v0.171.0 tool's saved-path hint is the supported handoff. `exec --json` supplies the session ID and carries the agent's report. The launcher independently checks destination presence. It records the report and does not infer a tool result from ordinary prose or from a zero exit. The reported source path is retained in the run summary and the agent leaves the file in place. Common PNG validation and recovery belong to subtasks 02 and 03.

The subprocess fixtures checked exact reviewed stdin values, byte-identical PNG copying, unavailable and failed tools as reported by the agent, copy failures, missing destinations and unknown outcomes. They reproduced the missing-payload case and verified one image launch with no automatic retry. The editor route test checked the displayed unavailable-tool diagnosis. The focused run passed 109 tests in 11 files, the final `npm test` passed 536 tests in 73 files, and `npm run comic:editor:check` passed. Verification used isolated fixtures, local CLI help and configuration, historical rollouts and the release source. It made no live image request.
