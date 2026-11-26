---
status: Done
subtask_of: plans/image_generator/prompt_review/04_cli_and_boundary_completion.md
---

# Review CLI colour conversion and interactive comic edits

## Goal
Users review sketch colour conversion and final-comic edits before generation, including requests prepared in interactive finished-comic sessions.

## Context
Second child of `04_cli_and_boundary_completion.md`, after 04a establishes CLI review/resume integration. Inspect `stages/stitch.ts`, `mainMenu.ts`, `cli.ts`, `stages/panel_review.ts` and `.agents/skills/comic-edit/SKILL.md`. Current colour conversion calls Codex directly; final tweaks and Modify Finished Comic hand control to interactive sessions. Preserve mechanical stitching, crop/resize, speech drawing and text-only panel edits.

## Requirements
1. Review each colour conversion separately, including actual sketch and reference previews; generate only the submitted request with its exact ordered inputs.
2. Final-comic tweaks and application-owned interactive editing sessions prepare a fully specified request and stop without generation. Give concrete review/resume navigation; execution uses the submitted request without rewriting it.
3. Changing the requested edit, inputs or target requires a fresh review. Cancel/exit/restart preserves existing comic and previous-image artifacts and never triggers generation or approval.
4. Keep text-only panel review and mechanical assembly usable without an image review gate. Update comic-edit instructions and user documentation to explain application review submission, publication and preserved downstream state.

## Implementation Plan
Reuse 04a's CLI bridge and shared review storage. Stage edits in temporary outputs and publish after validation. Separate interactive text/preparation sessions from image execution explicitly, coordinating launcher enforcement with 04c. Do not attempt to intercept arbitrary internal agent tool calls or enable unsupported browser sketch assembly.

## Testing Plan
Drive stitch and finished-comic menus using fixtures and a recording launcher. For multiple sketch panels, observe one pending review per image call and no unseen next-panel generation. Submit edited requests and compare launcher identity, prompt and ordered input bytes. Cancel final tweaks and compare final/previous artifacts. Restart pending operations and observe zero automatic generation. Exercise panel JSON editing, ordinary stitch and crop/resize and observe their existing output without image-review requirements.

## Verification Plan
Run focused lifecycle coverage plus affected stitch, main-menu, panel-review and mechanical regression suites and `npm run comic:editor:check`; run applicable repository checks. Add actual passing evidence to the parent inventory. No servers, commits or pushes.
