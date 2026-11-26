---
status: Done
subtask_of: plans/image_generator/prompt_review/better_image_prompts/plan.md
---

# Evaluate whether 03_image_gen.md belongs in image prompts

## Goal
Decide which guidance from `agent_docs/03_image_gen.md` still needs to reach image generation, now that image prompts are built from a template. The user sees the outcome in the reviewed prompt: either the doc is no longer referenced at all, or the rules that still matter appear in the template's **General Instructions** where they can be reviewed.

## Context
Parent: `plan.md`; template draft: `template.md`. The generation agent currently may read `03_image_gen.md` after the user has reviewed the prompt, so its contents shape the image without being reviewed. Much of the doc covers routing, reference selection, standard cast sizes and request assembly, which the pipeline now does in code (`tools/comic/stages/character_references.ts`, the measured placement in `editor/characterSizes.ts`, `editor/characterOnepass.ts`, `generationRules.ts`). Some sections, such as Roko's horn direction, fixed character decorations and lived-in continuity, may still be visual rules that nothing else supplies.

## Requirements
1. For each section of `03_image_gen.md`, record one of: already supplied by code (say where), belongs in the template's General Instructions (give the proposed wording and which operations it applies to), belongs in a per-comic generation rules file, or obsolete.
2. Produce a recommendation for the doc itself: delete, shrink to agent-facing workflow guidance not used in image prompts, or keep.
3. No image prompt references `03_image_gen.md` once the template is in use; any rule kept from it appears verbatim in the reviewed prompt.
4. Do not change code or delete the doc in this subtask. Record the findings in this file and adjust `template.md`'s General Instructions to match; leave the deletion or rewrite to the user's decision.

## Implementation Plan
Read the doc section by section and trace each rule to where the code supplies it, if anywhere. Check the motivating prompt in `../example_prompt.txt` and the current prompt builders for overlap. Write the findings as a table in a `## Findings` section here.

## Testing Plan
No code changes, so there are no automated tests. The user reviews the findings table and the updated General Instructions in `template.md`.

## Verification Plan
Search `tools/comic` and `agent_docs/instructions` for references to `03_image_gen.md` and list each in the findings, saying whether it is an image-prompt path that the template will replace or an agent-workflow reference that may remain.

## Findings

Code checked: `tools/comic/stages/character_references.ts` (reference sheets per character; only a one-line `look`, no horn rule), `editor/characterSizes.ts` + `editor/characterOnepass.ts` (measured placement boxes), `generationRules.ts` (per-comic rules file read by `readGenerationRules`, appended via `rulesBlock`).

### Per-section table

| Section of `03_image_gen.md` | Disposition | Where / proposed wording |
|---|---|---|
| Route the request (table, imagegen-skill advice) | Obsolete for image prompts | Routing is code; the template says "attached images are everything you need" and bans code compositing. Agent-workflow only (non-pipeline images). |
| Reference selection and precedence (1–5) | Supplied by code | `character_references.ts` picks sheets; scene/lived_in chosen upstream; template's precedence list replaces item 1. |
| Preserve reference details within the frame | Template General Instructions (render, tweak, region) | Verbatim wording below ("Keep the scene unchanged" already covers most; add small-details sentence). The "name the details / compare after" steps are agent workflow, not prompt text. |
| Character references table + Ailan/Chinese Room notes | Supplied by code (sheets) | `character_references.ts`; template "Identity" line. Ailan human-vs-robot choice is a code/reference-selection concern. |
| Chinese Room = wall monitor, no fourth body, blue monitor placeholder | Per-comic generation rules file (or General Instructions for render/tweak when Chinese Room is listed) | See wording below. |
| Roko horn direction | General Instructions (render, tweak, region, extract) — conditional on Roko in **Characters** | See wording below. Nothing in code supplies it. |
| Standard cast sizes | Supplied by code | Measured placement boxes (`characterSizes.ts`, `characterOnepass.ts`); template "Composition" gives pixel height. Monitor size/position stays fixed by scene image. |
| Apartment state/angle tables | Supplied by code / obsolete | Scene image is chosen before prompting and attached; tables are agent routing. |
| Fixed character decorations | Per-comic generation rules file | Placement is carried by the scene image; add only the "never fill collage slots / no brown backdrop / no duplicates" rules. |
| Lived-in continuity | Per-comic generation rules file | "No throw blanket on the couch; do not turn the loft into a factory; do not add décor." |
| Assemble the generation request (1–8) | Obsolete | The template is this assembly (input roles, edits, transparency, output). |
| Inspect, save and report | Agent workflow only | Post-generation review is covered by `rulesReviewPrompt` in `generationRules.ts`. |
| Pipeline manifest caveat | Obsolete / agent workflow | Not an image rule. |

### Proposed General Instructions wording (verbatim lines for `template.md`)
- Operations render, tweak, region: "Keep every detail of the attached scene that remains inside the frame — small fixtures, outlets, trim, wall decorations, furniture, clutter and lighting — unchanged in appearance, size and placement. Do not move off-camera objects into view."
- Only when Roko is under **Characters**: "Roko's two main crown horns sweep backward toward the rear of his skull, away from his forehead, eyes and nose; the tips never curl forward over his face. Keep the smaller lateral horns. 'Backward' follows his head through every turn, tilt and slouch, not a fixed page direction."
- Only when Chinese Room is under **Characters**: "Chinese Room is only the wall monitor, with his face drawn as printer dots on it. Do not draw a free-standing body; the human behind the wall stays unseen."
- Per-comic rules file (apartment comics): "The couch has no throw blanket. Ailan's collage keeps all photo slots unfilled ('Place photo here'). Do not add decor beyond the four character props; do not duplicate or relocate them."

### Recommendation for the doc
**Shrink** to agent-facing workflow guidance for non-pipeline images (routing table, reference tables, apartment tables, save/report), and remove it from every image-prompt path. The rules above move into the template / per-comic rules so they are reviewed. Deletion is not recommended yet: `00_start_here.md`, character notes and `comic-edit` skill link to its `#character-references` anchor. Decision is the user's.

### Reference audit
| Reference | Kind | Fate |
|---|---|---|
| `tools/comic/cliReview.ts:96` | Image-prompt path | Replaced by template |
| `tools/comic/editor/characterPromptReview.ts:76` | Image-prompt path | Replaced by template |
| `tools/comic/editor/characterSizes.ts:134` | Image-prompt path | Replaced by template |
| `tools/comic/editor/layerJobs.ts:116` | Image-prompt path | Replaced by template |
| `tools/comic/mainMenu.ts:64` | Image-prompt path (modify-request instructions) | Replaced by template |
| `comic_src/002_paperclips/editor-job.json:15` | Saved prompt text (generated artifact) | Stale once template used; no action |
| `.agents/skills/comic-edit/SKILL.md:32` | Agent workflow | May remain |
| `agent_docs/00_start_here.md:49,66`, `02_project_structure.md:33` | Agent workflow | May remain (update if doc shrinks) |
| `comic_notes/README.md:7`, `characters/{roko,max,chinese_room}.md:3`, `deep_dives/character_reference_states.md:3` | Agent workflow (anchor links) | May remain; keep `#character-references` anchor if doc shrinks |
| `agent_docs/instructions/` | No references found | — |
