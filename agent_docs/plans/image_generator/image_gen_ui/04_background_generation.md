---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Generate, regenerate, and approve backgrounds

## Goal

Generate or regenerate the selected panel's background, inspect it, and approve it before moving on.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Inspect stages/background.ts and review.ts. Separate per-panel generation from terminal review loops and explicit browser approval.

Dependencies: 02_new_comic.md; 03_panel_forms_and_approval.md

## Requirements

1. Reuse background prompts, reference resolution, sizing, and deterministic reference-image handling from `stages/background.ts`. Extract callable per-panel operations rather than running the terminal question loop in `stages/review.ts`. Use backend non-interactive jobs, with visible running/failure/retry states and disabled conflicting actions. Refresh image URLs after replacement so the browser displays the new output. Approval is an explicit browser action and persists separately from successful generation. Regeneration replaces the current result without an image-history UI and does not remove downstream images or approvals.

## Implementation Plan

Extract callable per-panel generation, connect shared jobs and approval controls, and read current saved panel data before generation. Preserve downstream work.

## Testing Plan

Observe a generated background for the selected panel, retry a failed job, and verify refreshing during a job does not duplicate it. Reference-only mode performs its existing mechanical operation without a Codex image call. Approval follows the agreed order and survives reopening. Regenerating one background preserves other panels and later-stage artifacts.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation

Reused the existing persisted editor job lifecycle and stage approval navigation.
Extracted shared background rendering from the CLI loop and exposed saved-panel
non-interactive generation. Added browser generate/regenerate and explicit stage
4 approval. Reference-only crop behavior, prompts, sizing and reference resolution
remain shared with the CLI. Temporary image publication preserves the existing
background on failure; downstream files and approvals remain untouched.

## Verification results (2026-10-31)

- Red: `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorBackground.test.ts`
  failed with HTTP 405 rather than 303 before the background action existed.
- Green: `node node_modules/vitest/vitest.mjs run tools/comic/tests/editorBackground.test.ts tools/comic/tests/editorJobs.test.ts tools/comic/tests/editorPanels.test.ts tools/comic/tests/editor.test.ts tools/comic/tests/background.test.ts tools/comic/tests/background_reference.test.ts`
  — 6 files, 36 tests passed. Real PNG fixtures cover reference-only sizing,
  failure preservation, retry with newly saved data, duplicate submissions,
  read-only refresh, approval persistence and downstream preservation.
- `node node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json` — passed.
- Node was invoked through the installed v22.16.0 executable because the sandbox
  cannot access the user runtime through PATH. No dependencies were installed.
- `scripts/work_dot_bat/update-project-structure.sh` — passed, no tree changes.
- The user-managed server at http://127.0.0.1:4310 returned HTTP 200. Browser
  inventory contained no available browsers/apps, so visual live walkthrough
  remains for user review after restarting the editor. Automated route tests
  exercise the rendered controls and action transitions without real model calls.
- No separate heavy suite is configured. No server was started; no real comic
  images or approvals were changed.
