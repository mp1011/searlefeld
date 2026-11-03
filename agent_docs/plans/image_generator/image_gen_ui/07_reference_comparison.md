---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Compare backgrounds and existing references

## Goal

Compare the current image with its background, location references, or character references without losing editor context.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Use stages/background.ts reference resolution and stages/character_references.ts mappings. References already exist under agent_docs/comic_notes/reference_images.

Dependencies: 03_panel_forms_and_approval.md; 04_background_generation.md; 05_character_generation.md

## Requirements

1. Complete the Image/Compare split. Resolve references using the existing background and `stages/character_references.ts` mapping logic. Restrict reference browsing to existing files under `agent_docs/comic_notes/reference_images`, filtered to the current location and cast. Provide reference selection, loading/empty/missing states, and independent comparison navigation. No reference creation or generation.

## Implementation Plan

Add independently controlled comparison browsing filtered through current panel location/cast and reference mappings.

## Testing Plan

With panels using different locations and casts, switch panels and compare options and observe the correct images. Verify comparison selection does not alter panel data, approval, or the current editing phase. Missing references display an actionable message while the current panel remains usable.

## Verification Plan

Run focused Vitest coverage for touched service/UI behavior with stubbed Codex and real image fixtures where relevant. Run TypeScript/build checks appropriate to the new editor entry point. Record exact commands and results. Walk through the user outcome with the user-managed server; agents must not start long-running servers. Routine automated checks do not require live image generation.

## Research and implementation results

- Used the medium small-enhancement TDD workflow. TaskCreate/TaskUpdate tools were unavailable; progress was reported in-session and recorded here.
- Added `tools/comic/editor/comparison.ts`, integrated read-only options in `app.ts`, and replaced the Compare placeholder in `panelView.ts`.
- Resolution reuses the background resolver and character mapping. Location choices are existing image files directly in the current location folder. Canonical confinement excludes outside roots; directory links are not browsed.
- Comparison GET controls retain panel and phase, and fall back to the current background when the requested comparison is absent from the new panel. No mutation or generation is performed.
- Added real PNG fixtures and route assertions for comparison filtering, selection, navigation, missing/empty states, confinement and unchanged persisted data.

## Verification results

Node was unavailable in the sandbox PATH. Commands used the installed runtime with the approved execution override:

- `& 'C:/Users/mwpas/AppData/Local/Author Software/nvm/installs/v22.16.0/node.exe' node_modules/vitest/vitest.mjs run tools/comic/tests/editorComparison.test.ts` — initial scaffold verification: 2 failed with `not implemented`; implementation: 2 passed.
- `& 'C:/Users/mwpas/AppData/Local/Author Software/nvm/installs/v22.16.0/node.exe' node_modules/vitest/vitest.mjs run tools/comic/tests/editor.test.ts tools/comic/tests/editorPanels.test.ts tools/comic/tests/editorBackground.test.ts tools/comic/tests/editorCharacter.test.ts tools/comic/tests/editorSpeech.test.ts tools/comic/tests/editorJobs.test.ts tools/comic/tests/editorComparison.test.ts` — 7 files, 26 tests passed.
- `& 'C:/Users/mwpas/AppData/Local/Author Software/nvm/installs/v22.16.0/node.exe' node_modules/typescript/bin/tsc -p tools/comic/editor/tsconfig.json` — passed.
- No separate heavy suite is configured. No live image generation was needed.
- The user-managed server responded on port 4310. Browser walkthrough could not run because the UI tool reports no available browsers or apps. Restart the user-managed server and follow the comparison walkthrough in `agent_docs/deep_dives/local_comic_editor.md` for visual review. No agent started or restarted a server.
