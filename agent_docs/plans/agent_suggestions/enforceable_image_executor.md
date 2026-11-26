---
status: Not Started
---

# Enforceable image executor integration

## Goal
Users can submit a reviewed character image request knowing that preparation cannot generate images and generation receives exactly their reviewed values.

## Context

Superseded as a prerequisite by the user's clarification on 2026-11-21: keep the existing image AI, ask the agent to fully specify the prompt, show it for review, and then resume generation. The original proposal below records an optional stronger isolation design; it is outside the requested change and must not block prompt-review implementation.
Unblocks [resolved character review](../image_generator/prompt_review/01_resolved_character_review.md). The editor currently launches an unrestricted agent through `tools/comic/codex.ts`; its interface neither exposes image-tool arguments nor restricts preparation capabilities. Preserve existing working changes. Do not switch to a paid API without explicit authorization.

## Requirements
1. Select a supported direct image executor or extend the launcher with a trusted tool broker. Document the concrete integration and its capability controls.
2. Preparation has no image capability, including through subprocesses or other reachable tools. Generation submits the immutable reviewed request without an interpreting agent or appended visual instructions.
3. Record final prompt, ordered absolute input paths and roles, options, preservation requirements, output requirements and destination at the production boundary. Bind execution to revision and input content digests; reject stale requests and deduplicate submissions.
4. Integrate the chosen executor with the original subtask's review UI and lifecycle; retain explicit candidate acceptance separately. Never present a recording test double as proof of production enforcement.

## Implementation Plan
Decide which integration can provide the required capabilities, with its runtime availability and authorization established. Implement the adapter and capability separation, then resume the original subtask's end-to-end review implementation. Remove generation-rules retries from the reviewed execution path; resolve rules before review and return retries to review.

## Testing Plan
Run the actual production adapter against an isolated local protocol fixture: assert exact submitted request values and input bytes, zero generation during preparation/edit/cancel, rejection after an input replacement or stale revision, and a single invocation after duplicate submission. Attempt generation through every capability reachable during preparation and observe denial. Exercise the character action route and review form using that boundary recorder. Protocol tests must exercise the same serialization and enforcement code as production, without a paid image call.

## Verification Plan
Run focused adapter and character review integration tests, affected editor tests and `npm run comic:editor:check`. Document what the local protocol fixture proves and any external service guarantees it depends on. Do not start a server or generate paid artwork. If the selected integration cannot provide enforcement, retain the original blocked status and report the concrete limitation.
