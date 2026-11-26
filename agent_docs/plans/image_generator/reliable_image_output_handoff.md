---
status: Ready for Review
plan_order:
  - plans/image_generator/reliable_image_output_handoff/01_cli_artifact_contract.md
  - plans/image_generator/reliable_image_output_handoff/02_validated_staging.md
  - plans/image_generator/reliable_image_output_handoff/03_recover_retained_output.md
---

# Reliable image output handoff

## Goal
Save the actual result of a reviewed image-generation request reliably, and report an actionable failure when generation or output retrieval cannot be verified.

## Context
The failed save in `comic_src/002_paperclips/logs/063.output.txt` attempted to decode `%TEMP%/codex_image_payload.txt` into `165cb496-e04f-49f0-a243-45fd9b01c9f0.onepass.png`. That payload did not exist. The matching Codex rollout records a completed built-in image event with a different, exact local PNG path. The PNG was still present when inspected. The later `thread ... not found` error was recorded after the save attempt, and the available evidence does not establish a causal link.

`tools/comic/codex.ts` launches `codex exec`. Reviewed image calls now use JSONL to carry a structured agent report alongside launcher observations. `editor/promptReview.ts` instructs the agent to copy the exact PNG identified in the tool result. `RunHooks.generates` identifies the expected destination.

Read `agent_docs/deep_dives/local_comic_editor.md`, `agent_docs/03_image_gen.md`, and the existing prompt-review plans before implementation. Preserve unrelated working changes. This plan fixes output handling within the existing configured image workflow; the optional capability-isolated executor proposal is not a prerequisite.

## Requirements
1. Establish the actual image-generation capability and return format available to the production CLI session. Do not infer availability from this chat's tools, an agent's prose, or a successful process exit. If availability cannot be established, report that limitation explicitly.
2. Define an explicit handoff supported by that capability: a returned local artifact, returned image bytes, or a documented retrieval handle. Never assume a temporary payload filename or invent an artifact path. If the CLI cannot expose results to application code directly, document and implement the supported agent-side save procedure and state that trust boundary accurately.
3. Keep the existing configured AI/provider and reviewed prompt, ordered attachments, options, revision checks and submission deduplication. Do not switch to a paid API or alternate provider as part of this fix.
4. Save the original returned image mechanically without visual edits. Use a per-request staging location, verify that the result is a readable PNG, and pass it through the existing dimension/transparency checks and candidate-acceptance flow. Preserve existing wrong-size-image review behavior. Publish only after the relevant checks succeed.
5. Treat process success and agent claims as insufficient evidence of image success. Distinguish unavailable capability, generation failure, missing output, retrieval/save failure and invalid image where evidence permits; use an explicit unknown state otherwise. Do not claim that an image was generated or lost without supporting evidence.
6. Preserve any returned artifact or retrieval metadata after a save failure so a mechanical save can be retried without another image call. Such recovery must remain bound to the same request and existing cancellation/staleness rules. Never generate a second image automatically. A new generation requires explicit submission through review.
7. Record the request/revision, output-handoff method, tool/artifact identifiers when actually available, save outcome and validation outcome. Avoid logging base64 image bodies or credentials. Do not fabricate internal tool-call evidence if the CLI does not expose it.
8. Keep previous approved artwork intact on every failure. Clean up only request-owned temporary files; do not recursively search shared temporary directories for guessed replacement images. Ensure normal cleanup does not discard a recoverable returned artifact.

## Implementation Plan
1. Inspect the configured launcher, CLI capabilities and any existing successful image-output logs to identify the real output contract. Use local documentation/help and protocol fixtures first; consult official documentation if needed. Record the observed contract and its limits. Do not make a real image call merely to investigate.
2. Implement the smallest supported handoff in `tools/comic/codex.ts` or a focused adapter beside it. Extend the result type only with metadata that the production integration can actually supply. If a documented agent-side save is required, provide concrete instructions for handling the actual tool result and stopping clearly when no result is available; do not present prompt instructions as enforced tool interception.
3. Add application-owned staging, artifact validation and structured failure reporting at the shared reviewed-generation boundary. Audit `editor/characterPromptReview.ts`, other callers of `generationPrompt`, and `generationRules.ts` so wrappers cannot silently retry a reviewed request or confuse subprocess exit success with a saved image.
4. Integrate artifact retention and mechanical save recovery with persisted jobs, restart, cancellation and cleanup. Show the available evidence and recovery action in the existing progress/error UI. Keep candidate acceptance separate from saving a generated artifact.
5. Update the local editor documentation with the supported handoff, failure categories, recovery lifecycle and the remaining agent/tool trust boundary. If the current CLI has no supported way to retrieve or save a result, document the concrete blocker rather than substituting an unapproved provider or a guessed payload mechanism.

## Testing Plan
Use isolated comics and fixtures that exercise the same parsing, saving and validation code used in production. Cover:

- A supported returned artifact or byte result is saved as the same PNG bytes and enters the existing candidate flow.
- A successful process exit with prose but no output fails clearly; a claim that generation completed does not supply missing evidence.
- The observed missing-payload case fails without inventing a payload, searching shared temporary directories or retrying generation.
- Unsupported capability, explicit tool failure, missing artifact, corrupt/non-PNG output and write failure produce evidence-appropriate errors while preserving approved artwork.
- A save failure retains recoverable output; recovery saves the same result with zero additional image calls, including after restart when supported. Stale or cancelled jobs cannot publish retained results.
- Wrong-size PNGs and transparency requirements continue through their existing validation/review paths.
- Duplicate submissions and wrapper behavior permit at most one generation per approved submission; recovery and error handling do not modify reviewed request values.

Fixtures establish local handoff behavior, not live image-tool availability. Document any part of the actual tool return contract that remains unverified.

## Verification Plan
Run focused launcher, handoff and reviewed-generation lifecycle tests, affected editor tests, and `npm run comic:editor:check`. Inspect failure messages and retained artifacts in isolated fixtures. Do not start a server, alter real comic artwork, or generate paid artwork for verification. Record the commands and results, the production contract used, and any outstanding integration limitation before marking this plan Done.

## Research

- The editor and comic CLI construct `withGenerationRules(createCodex(), …)`. From the comic launch directory, the installed Node 22.16.0 npm path resolves `codex.cmd` to `codex-cli 0.171.0`. `codex exec --help` lists `--json`, and `codex features list` reports `image_generation` as stable and enabled. `codex mcp list` showed the app bridge disabled and no configured image MCP. `codex debug prompt-input` produced model input without an image capability inventory.
- The local rollout for each of `047`, `050`, `053` and `063` contains a completed `image_gen.generation` event with a saved path. All four exact PNG paths existed during inspection. The first three rollouts identify the same paths copied in their comic transcripts. Run `063`, like `050` and `053`, used provider `openai` and model `gpt-6.1-terra`. The parent command never wrote the requested destination in `063` even though the built-in tool persisted an artifact. The registered feature and these matching traces establish the supported path for the observed configuration. A future session's effective tool exposure and the new prompt's compliance were not probed with live generation.
- The v0.171.0 built-in tool gives the agent a model-facing image and an exact saved path when persistence succeeds. In code mode the path appears in `output_hint`. The paired `codex exec --json` protocol omits the built-in image extension event, so the editor's adapter captures the CLI thread ID and receives the copy outcome and optional artifact path as an agent-authored report. Generation IDs visible in historical rollouts are unavailable through this launcher interface. The implementation does not read or parse rollouts. [Image tool source](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/tool.rs) · [Artifact hint source](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/artifact.rs) · [Exec JSONL mapping](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs)
- Reviewed image calls keep the same executable, provider selection, `-C`, sandbox and stdin with exact reviewed values, and add `--json`. `CodexResult.imageHandoff` carries the submitted revision, `agent-copy-local-png` method, CLI-emitted thread ID when available, destination presence, and the parsed agent report. An agent-reported path is a possible recovery reference. The launcher neither opens that source path nor proves its provenance, and the agent leaves the source in place. Subtask 02 owns common staging and PNG validation. Subtask 03 owns persisting and using eligible recovery references.

## Recovery verification

- The persisted comic editor and CLI can retry the mechanical save for the original revision after restart. Recovery uses the validated staged PNG or a readable, agent-reported PNG under the configured Codex home's `generated_images/<thread ID>/`. A recorded digest binds retries to the same bytes. Codex owns the source artifact and its lifetime. The CLI's report still supplies the connection between that file and the image tool invocation.
- Fixtures showed byte-identical output, one total image launch, preserved earlier artwork, and rejection of cancelled, changed, or stale requests. Final-comic and corrective-redraw dispatch fixtures resumed without another image launch. Missing references remained discardable. These runs simulated the CLI handoff without generating paid artwork or starting the editor server.
- The focused launcher, editor and CLI suites passed 106 tests. `npm test -- --reporter=dot` passed 558 tests in 73 files. `npm run comic:editor:check` passed.

## Final verification

- This checkout already contained implementations for all three subtasks. The final pass added subprocess regressions for failure to write the image run's output log, failure to write the text-only rules check's output log, and a nonzero CLI exit after a reported copy. The first two failures now warn and preserve the valid handoff. The third retains the decoded PNG for explicit recovery. The retry transferred identical bytes with one total image launch.
- With Node 22.16.0, `npm.cmd test -- --reporter=dot` passed 561 tests in 73 files, and `npm.cmd run comic:editor:check` passed. The configured launcher resolved to Codex CLI 0.171.0 from the comic directory. It advertised `--json` and reported the stable image generation feature enabled. Verification used historical traces and isolated fixtures. Effective image-tool exposure in a new production session and agent compliance remain unverified by a live image call.
