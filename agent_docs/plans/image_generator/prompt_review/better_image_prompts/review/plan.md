---
status: Done
---

While the prompt itself looks fine, trying to generate a single character image generated all characters. This suggests way may have lost some of the prompting instruction. Please investigate.
# Research (2026-11-23)
Reproduced from `comic_src/002_paperclips/editor-job.json` (panel 3, revise roko, "match his position to panel 1"). The old `onepassPrompt` said "produce an image in which **this character** is drawn" and ended with "Include no ... additional characters". The template prompt lost that framing in three ways:
1. **Precedence inversion.** `# Panel` is filled from `panel.background.description`, which describes the whole panel ("Roko resumes playing while Max watches him expectantly"). The precedence list ranks Panel *above* General Instructions, which is where the only "no other characters" rule was. So the prompt told the generator that the description of Max outranks the rule against drawing Max.
2. **Whole-panel framing.** The intro said "Create one image for panel 3", meaning the whole panel, not "add roko".
3. **Cross-panel references.** Preparation resolved "match panel 1" by attaching `00_background_character_speech.png`, which shows both characters, with nothing limiting it to roko.

Also, "Other characters (scale only)" appears only when the panel is measured, so unmeasured panels did not name the other characters at all.

# Context
- `tools/comic/editor/imageRequest.ts`: renderer and preparation prompt.
- `tools/comic/editor/characterOnepass.ts` (`prepareOnepass`): fills the request fields for render and tweak.

# Implementation Plan
- New field `excludedCharacters` on `ImageRequestFields`. `prepareOnepass` fills it with the panel's other characters, whether or not the panel is measured.
- For render and tweak with excluded characters, the renderer adds:
  - a `# Scope` section above the precedence list. It says to draw only X and not Y, and that it outranks the Panel description, the User Instruction and any attached panel images.
  - "that draws only X" in the intro.
  - a note under `# Panel` that the description covers the whole panel.
  - "Do not draw Y" in General Instructions.
- The preparation prompt tells the agent to restate cross-panel references in terms of X only.
- Whole-panel requests are unchanged.

# Testing Plan
- `tests/imageRequest.test.ts`:
  - Scope section position and text for render and tweak.
  - No scope for whole-panel requests.
  - Preparation scope sentence.
- `tests/characterOnepass.test.ts`: an unmeasured two-character panel's prompt says "Do not draw Bea".

# Result
- Implemented as planned. All tests pass (499 in tools/comic) and `run-checks.sh` passes.
- Docs updated: `template.md` (Scope section) and the deep dive `local_comic_editor.md`.
- Not verified against a live image generation run. The fix is prompt text, so how well the generator follows it can only be judged by re-running the panel 3 roko revision in the editor.
