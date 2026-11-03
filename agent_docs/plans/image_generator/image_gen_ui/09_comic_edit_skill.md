---
status: Done
subtask_of: plans/image_generator/image_gen_ui/plan.md
---

# Add the companion `/comic-edit` skill

## Goal

In a separate interactive Codex session, request an advanced edit by comic, panel, and image stage, then see the result when refreshing the local editor.

## Context

Parent: [Image Generator UI](plan.md). Inherit the parent decisions and scope limits.

Apply the skill-creator skill during implementation. Target .agents/skills/comic-edit/SKILL.md; document the actual completed UI/backend contracts.

Dependencies: 03_panel_forms_and_approval.md; 05_character_generation.md; 06_speech_generation.md; 08_full_comic.md

## Requirements

1. Create a repository skill under `.agents/skills/comic-edit/` using the skill-creator workflow when implementing this task. Document the resolved comic paths, panel-number convention (user-facing panel 1 maps to artifact index 0), stage artifacts, MVP/CLI character workflow distinction, and persisted state rules. Support ordinary requests such as editing the character image in panel 1 of `002_paperclips`. Ask for clarification only when the target is ambiguous. Respect the agreed preservation of downstream work; tell the user which stages they need to revisit. The website never launches this interactive session.

## Implementation Plan

Implement target resolution, appropriate reference loading and advanced edit guidance as a repository skill. Use disposable-comic walkthroughs to validate stage and panel selection.

## Testing Plan

Walk through a representative edit request against a disposable fixture comic, verify the intended panel/stage is selected, unrelated artifacts survive, and refreshing the editor shows the updated image or panel data. Exercise an ambiguous target and verify clarification occurs before edits. Validate the skill using the skill-creator's prescribed checks.

## Verification Plan

Run skill-creator validation. Record a disposable-comic walkthrough showing correct comic/panel/stage resolution, the edited result after browser refresh, and clarification before editing an ambiguous target.

## Implementation and verification results

Created `.agents/skills/comic-edit/SKILL.md` using the skill-creator workflow.
It documents exact comic/stage resolution, one-based user and resume panel numbers
versus zero-based artifact/acceptance indexes, reference loading, UI scene digest
publication, separate CLI mask validity, speech-layer compositing, atomic validated
panel saves, concurrent-edit precautions, and downstream preservation/revisit advice.
The website does not launch this interactive session.

- Skill-creator `quick_validate.py .agents/skills/comic-edit`: passed (using
  `uv run --with pyyaml python` and `PYTHONUTF8=1` on Windows).
- Independent disposable-comic forward walkthrough: passed. Only panel 1's
  character composite and UI digest changed; 24 unrelated/downstream files stayed
  hash-identical. UI validity passed; refreshed editor routes returned the new PNG
  bytes and decoded blue pixels. Ambiguous request received clarification before
  any writes. See [walkthrough evidence](../../../deep_dives/comic_edit_walkthrough.md).
- `npm run comic:editor:check`: passed.
- Project structure regeneration/check: passed, no listing changes required.
- No real comic modified, model call made, or server started. Refresh verification
  used rendered editor routes, not a live browser. The walkthrough records that
  boundary and the remaining optional user-managed browser spot check.
