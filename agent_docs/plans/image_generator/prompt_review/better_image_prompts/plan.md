---
status: Done
plan_order:
  - plans/image_generator/prompt_review/better_image_prompts/01_evaluate_image_gen_doc.md
  - plans/image_generator/prompt_review/better_image_prompts/02_template_renderer_initial_render.md
  - plans/image_generator/prompt_review/better_image_prompts/03_revision_flows.md
  - plans/image_generator/prompt_review/better_image_prompts/04_extraction_flows.md
  - plans/image_generator/prompt_review/better_image_prompts/05_region_sketch_silhouette_flows.md
  - plans/image_generator/prompt_review/better_image_prompts/06_cli_flows.md
---

# GOAL
The image generation prompt is poorly organized which could result in the agent getting conflicting instructions. The previous work to show the prompt before generation makes this even more clear.

# Proposed Solution
- Fit image generation to a template, organized for both agent and human clarity
- a starting point for the template is at `agent_docs\plans\image_generator\prompt_review\better_image_prompts\template.md`. This is not intended as a final design, rather this is the kind of shape we expect
- the existing "prompt review" tries to get the agent to produce a json file. Instead, fill out the image generation template
    - fill as much as can be done programatically, leaving the LLM to fill out specific sections if needed.

# Decisions (2026-11-22)
- **Template placeholders.** Parenthesised text in the original template was a placeholder. `template.md` now replaces it with fixed prose plus `{{placeholders}}` filled from `panels.json`, `character_references.ts`, measurements and job settings. `[LLM: ...]` marks the only text the preparation agent writes.
- **Precedence**, lowest to highest: general rules < rules from `panels.json` < the user's immediate instruction. The rendered prompt states this order.
- **Image references leave the prompt text.** They travel as structured JSON beside the prompt, grouped the way the template grouped them: `attach` (scene, previous image, identity references, placement guide, front layers, any panel image the request needs) and `available` (finished panel images). Each entry carries a path and role, plus a digest for the review gate.
- **Finished panel images are read only on demand.** The agent is told to open an `available` image only if the request needs it. During preparation, an image it uses moves to `attach` so the reviewed list stays exact. During generation, it stops and reports instead of adding one.
- **`03_image_gen.md` may not be needed.** The template no longer references it. Subtask 1 evaluates which of its rules, if any, move into General Instructions.
- **Sections added to the template:** Other characters (scale only), Composition (placement box and guide, front layers, scene preservation), Revision, Extraction, Region and Output. Sections are marked with the operations they apply to: render, tweak, extract, region, layer.

- **Review UI:** one textarea for the entire rendered template.
- **Preparation always runs** and the review always shows the full prompt, including for operations with no user instruction.

## Subtasks
01 can run at any time. 02 builds the shared renderer that 03–06 depend on.

1. [Evaluate whether 03_image_gen.md belongs in image prompts](01_evaluate_image_gen_doc.md).
2. [Template renderer, structured inputs, initial character renders](02_template_renderer_initial_render.md).
3. [Character and candidate revisions](03_revision_flows.md).
4. [Character and layer extraction](04_extraction_flows.md).
5. [Region edits, seams, sketches, stitch previews, silhouettes](05_region_sketch_silhouette_flows.md).
6. [CLI and interactive workflows](06_cli_flows.md).



