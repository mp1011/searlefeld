---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# Character Stage: Full Render

## Goal
From the confirmed placeholder position, the user runs the Full Render: the agent draws the full-colour character inside the rectangle, every pixel outside the rectangle is identical to the base background, and the user can confirm the result, which marks the character as an Approved Character.

## Context
- Depends on subtask 03 (confirmed placeholder rect, stage `full`).
- The agent is told to match the background pixels inside the character region as best it can. Pixels outside the rect are enforced in code (copied from the base image) regardless of what the agent returned.
- Base image is the flattened background for this panel; with multiple characters, render each against the base plus previously approved characters.
- Use the staged/validated generation pattern from subtask 02 and character reference sheets as image inputs (`agent_docs/03_image_gen.md`).

## Requirements
1. A "Render Full" action per character runs the agent with the placeholder rect, references and prompt.
2. The result is composited so pixels outside the rect are byte-identical to the base image.
3. The user sees the result and can re-render or go back to earlier stages.
4. "Confirm Full Render" sets the character's stage to `approved`.
5. Invalid generation (wrong size) leaves previous files unchanged.

## Implementation Plan
Prompt builder, pure `restrictToRect(base, generated, rect)`, staged generation, route and view additions.

## Testing Plan
- Unit: `restrictToRect` with fixture images yields output where every pixel outside the rect equals the base and every pixel inside equals the generated image.
- Unit: prompt contains the rect, the character reference, the user's extra prompt, and the instruction to match the background (fake agent records it).
- Editor route with a fake agent returning an image that differs everywhere: the published image still equals base outside the rect; a wrong-sized result returns an error with files unchanged; confirm sets stage `approved`.

## Verification Plan
`npm test`, `npm run comic:editor:check`, `scripts/work_dot_bat/run-checks.sh`.
