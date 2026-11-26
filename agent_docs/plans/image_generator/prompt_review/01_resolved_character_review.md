---
status: Done
subtask_of: plans/image_generator/prompt_review/plan.md
---

# Review resolved character renders before generation

## Goal
Users can inspect and edit the actual image prompt and all image inputs before submitting a character render, including requests referring to another panel.

## Context
Parent: `plan.md`. Start with `tools/comic/codex.ts`, `generationRules.ts`, `editor/characterOnepass.ts`, `editor/jobs.ts`, `editor/actions.ts`, and `editor/progressView.ts`. Existing Codex prompts instruct an agent that can interpret and rewrite them; displaying those outer prompts is insufficient. Read `agent_docs/deep_dives/local_comic_editor.md` and `03_image_gen.md`. Preserve unrelated working changes.

## Requirements
1. Split the existing agent workflow into two runs. First ask the agent to fully specify the image-generation prompt and inputs, write a structured prepared request, and stop without generating an image. Keep the existing Codex image-generation capability and configured AI; no new provider, paid API, or tool broker is required.
2. The prepared request contains the complete final prompt, ordered absolute input paths and roles, supported generation options, preservation instructions, and output requirements/destination. After review, invoke the existing agent with the submitted request and instructions to use those exact values with its existing image tool. Do not ask it to design or elaborate the prompt again.
3. Show an editable full prompt and previews of every input in a shared review UI, with editable input selection and roles. Resolve references against the current comic. Missing images and ambiguous panel/stage choices prevent submission and offer explicit resolution.
4. Initial character renders use this flow. Opening, preparing, editing, refreshing, and cancelling review make zero image calls. Only explicit submission permits generation with the exact reviewed values.
5. Bind submission to a revision of the request and input contents. Changed inputs or stale forms require renewed review; duplicate submission cannot create duplicate image calls. Keep reviewed temporary inputs available until submission or cancellation.
6. Enforce the review gate in application control flow: the generation run is reachable only through explicit submission of a valid prepared request. Document the existing agent's responsibility to stop after preparation and to use approved values during generation. OS-level capability isolation and interception of internal image-tool calls are outside this change; their absence is not a blocker.

## Implementation Plan
Keep `createCodex()` and the existing configured image AI. Introduce separate preparation and generation instructions around that launcher. Preparation asks the agent to inspect the current comic and resolve the full image prompt and references into a validated JSON artifact, then stop. Parse that artifact into a persisted pending review, not into an immediate generation call. Invalid or incomplete output produces a preparation error with no generation run.

Show the prepared artifact in a shared editable review form. On submission, validate its revision and input contents, atomically reserve execution, and pass the submitted artifact to the existing generation agent. The execution instruction supplies the reviewed prompt verbatim and tells the agent to invoke its existing image tool without rewriting it. Resolve style, references and comic rules before review; a corrective regeneration creates another pending review. Keep candidate acceptance separate. Document the two runs and their logs in the local editor guide.

## Testing Plan
Use isolated comics and a recording Codex launcher that returns a structured prepared request for the preparation run. Start a character render through its action route: observe one preparation run, a review form with full prompt, roles, absolute paths and working previews, and zero generation runs. Edit text and inputs, submit, and compare the approved artifact and generation instruction with the submitted values. Cancel and observe no generation run or published artwork. Exercise “match Panel 1” with different comics, missing images, and ambiguous stages. Replace an input after review and submit a stale revision; observe rejection and no generation run. Submit twice and observe one generation run. Malformed preparation output must never fall through to generation.

## Verification Plan
Run focused action-to-launcher lifecycle tests, existing affected character/editor tests, and `npm run comic:editor:check`. Exercise persisted review state, route responses, preview bytes, submitted artifacts and launch counts rather than only checking prompt strings. These tests establish application sequencing and the data handed to Codex; they do not claim to intercept the agent's internal image-tool arguments. Do not start a server or generate paid artwork for verification.

## Research

Launcher inventory before implementation on 2026-11-21:

- `editor/actions.ts` sends `/character-render` directly to `EditorJobs.onepass`; `editor/jobs.ts` starts a running job and calls `renderOnepass` with the recording Codex wrapper.
- `editor/characterOnepass.ts` creates a temporary source copy and placement guide, builds `onepassPrompt`, and calls `codex.runNonInteractive(dir, prompt, { generates: temp })`. The prompt tells an agent to use image generation and save a PNG. It is not an image-tool request. The temporary source is removed in `finally`, so a future review lifecycle must take ownership of it.
- `codex.ts` exposes process-level `runNonInteractive` and `runInteractive` only. Production `editor/server.ts` uses `createCodex()`, which launches `codex exec -C <comic> -s workspace-write --skip-git-repo-check -`. There is no final-tool-request interception, structured image executor, or capability restriction for preparation in this integration. `RunHooks.generates` is output metadata, not tool authorization.
- `generationRules.ts` appends comic rules and can regenerate once after an agent review. The current one-pass branch precedes that wrapper in `jobs.ts`; other image branches use it. A shared reviewed executor must resolve these rules before review and require another submission for any regeneration.
- `progressView.ts` displays recorded outer prompts. Those records cannot reveal or constrain the agent's later image-tool arguments. `tests/codex.test.ts` observes process arguments, stdin, output and logs, rather than the internal image invocation.

## Scope correction after user clarification

The existing launcher already provides image generation with the configured AI. The requested change is to ask that agent to fully specify the prompt first, show it for user review, and generate only after submission. The earlier requirement for a capability-separated tool broker was an added architectural constraint, not a prerequisite for this workflow.

The launcher inventory above remains useful context, but its lack of internal tool interception does not block implementation. Preparation and execution are agent instructions separated by persisted application state and explicit user submission. Be precise about that trust boundary in implementation documentation and test claims.

The earlier [executor suggestion](../../agent_suggestions/enforceable_image_executor.md) is no longer a dependency. No provider decision or additional authorization is needed to use the existing workflow.

## Implementation and verification

Implemented the initial character Render/Regenerate flow using the existing Codex launcher and configured image AI:

- `editor/characterOnepass.ts` separates retained local input preparation from dimension-checked publication.
- `editor/characterPromptReview.ts` runs agent preparation into a validated JSON artifact, resolves rules/chosen-reference contributions before review, and submits approved values in a separate generation run.
- `editor/promptReview.ts` provides the shared request schema, input hashing/confinement, full editable prompt/input/options review with previews, unresolved-reference handling, and generation instructions.
- `editor/jobs.ts` and `editor/actions.ts` persist pending review, require explicit submission, reject stale context/revisions/contents, deduplicate submissions, and preserve inputs through restart. Unsaved edits cause renewed review rather than generation of older values. Cancellation preserves previous artwork and character state; generation retains the existing size-mismatch and later image-acceptance flows.

Verification on 2026-11-21: `npx vitest run tools/comic/tests` passed all 416 tests across 64 files, including 12 new action-to-launcher lifecycle tests. `npm run comic:editor:check` passed. Existing render/extraction/measurement/reposition fixtures now model preparation and explicitly submit review before checking image results. Tests inspect actual rendered routes, image response bytes, persisted state and generation-run payloads/call counts; they do not claim interception of the agent's internal image tool.

No server or real model/image call was started. Browser review remains available on the user-managed editor as documented in `agent_docs/deep_dives/local_comic_editor.md`. The configured agent is instructed to avoid generation during preparation and to use the submitted values verbatim during execution; application sequencing is enforced, while agent tool compliance remains the existing trust boundary.

Workflow progress: scope/clarity review, exploration, failing lifecycle tests, implementation, regression/type verification and documentation complete. This subtask is ready for user review; the parent and subsequent operation integrations remain incomplete. TaskCreate/TaskUpdate tools are unavailable, so phase progress is recorded here.
