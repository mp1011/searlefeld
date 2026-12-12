---
status: Done
---

# GOAL
When the panels.json file is first created for a comic, it needs the ability to notice new named characters that don't already exist in the system, and ensure they are added.

# Acceptance Criteria
When a new comic is started, and it mentions a character the system doesn't already know about, the user is shown the new character names and asked to confirm if they want to add these characters. If the user says yes, a new character entry is created.

## Research

Scaffolding writes a blank template. The CLI and local editor fill it using the same Stage 2 prompt and validation. The Calendar situation illustrates why the prompt needs to preserve unfamiliar names: its draft put Jenna's dialogue in the background description and gave her no cast entry.

## Context

- `tools/comic/stages/panels.ts` and `tools/comic/editor/jobs.ts` own the two entry points.
- `agent_docs/comic_notes/characters/` holds cast notes. The character-sizes config also identifies registered characters such as Micah.

## Implementation Plan

- Preserve names supplied by the situation, including characters mentioned off-panel. Compare names against the cast after validating the draft.
- Offer one Add or Skip choice before Panel Review. On Add, create starter notes in the existing secondary-character directory so future comics recognize those characters.

## Testing Plan

- Drive initial generation with a fake Codex runner in the CLI and through the editor routes. Observe the names and controls shown, files created on Add, files absent on Skip, and progression into Panel Review.
- Verify that case and separator variants are deduplicated, registered names and unnamed roles are skipped, and the editor keeps an unanswered review across a restart.
