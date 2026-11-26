---
status: Ready for Review
subtask_of: plans/image_generator/reliable_image_output_handoff.md
---

# Recover the saved result without regenerating

## Goal

A user can retry a failed mechanical save from the progress or error screen and review the same generated image, including after a restart when the retained artifact is still accessible.

## Context

Depends on 01 for supported artifact references and 02 for staging, validation and cleanup ownership. Reuse the persisted editor job and CLI review paths. Candidate acceptance remains a later action.

## Requirements

1. Persist recoverable output or retrieval metadata with its original request/revision and the save and validation outcomes. Restore recovery eligibility after restart when supported by the artifact lifetime.
2. Show a mechanical save retry when recovery is available and show the relevant failure evidence. Recovery uses the same validation and candidate path with zero new image launches.
3. Apply existing cancellation, revision, input and source staleness guards before recovery can publish to candidate flow. Deduplicate concurrent or repeated recovery actions. Keep previous approved artwork intact when recovery fails.
4. Clean up only request-owned files when the request settles or the user discards it. Repeated save failures retain recoverable output. Document the recovery lifecycle and limits in the local editor guide.

## Implementation Plan

Thread retained metadata through existing persisted job records and use explicit recovery actions in the affected error UI and CLI review flow. Bind reads to the original request and the supported artifact contract, then reuse the staged save and flow continuation. Make settlement and cleanup safe against restart and duplicate action delivery.

## Testing Plan

Force a save error in an isolated comic, restart using the same persisted state and recover after removing the error. Assert byte-identical candidate output, preserved approved art and a single total image call. Exercise repeated and concurrent recovery, cancellation, stale review and changed input, missing retained artifacts, and cleanup after discard. Observe UI eligibility and outcome through the action router and CLI review interfaces.

## Verification Plan

Run focused persisted-job, launcher and reviewed-generation lifecycle tests, affected editor and CLI suites, and `npm run comic:editor:check`. Inspect retained metadata and artifacts in isolated fixtures. Summarize production contract limits and test results in the parent plan before requesting review.

## Implementation notes

- `reviewedImage.ts` records the retained source and SHA-256 digest in the per-revision result journal. The supported external reference is an agent-reported PNG inside the built-in tool's directory for the CLI-reported thread. Recovery reads the exact path, validates and transfers the PNG mechanically, and records the result. Discard retains diagnostic evidence and removes the request-owned stage copy.
- The persisted comic job and CLI pending review preserve the submitted request and context. The editor job offers **Retry image save** and **Discard pending save**, and the CLI offers **r** when the file is accessible. Recovery passes through the same flow-specific validation and review. CLI final edits resume against the existing final image, and a pending corrective redraw resumes without launching a new initial render.

## Verification

- The restart fixture failed before implementation at the missing **Retry image save** control. After implementation it verified byte-identical candidate output, unchanged approved art, and one total image launch. Other fixtures exercised duplicate and repeated retries, stale revisions and changed inputs or sources, cancellation, missing stage files, discard cleanup, and thread-confined external artifacts.
- The CLI fixtures exercised concurrent recovery through persisted review, plus final-edit and corrective-redraw recovery through dispatch. The focused launcher, recovery and related editor suites passed 106 tests. The full suite passed 558 tests in 73 files, and `npm run comic:editor:check` passed. Verification used isolated comics and simulated image calls.
