---
status: Ready for Review
plan_order:
  - plans/image_generator/image_gen_ui/01_local_editor_and_comic_browser.md
  - plans/image_generator/image_gen_ui/02_new_comic.md
  - plans/image_generator/image_gen_ui/03_panel_forms_and_approval.md
  - plans/image_generator/image_gen_ui/04_background_generation.md
  - plans/image_generator/image_gen_ui/05_character_generation.md
  - plans/image_generator/image_gen_ui/06_speech_generation.md
  - plans/image_generator/image_gen_ui/07_reference_comparison.md
  - plans/image_generator/image_gen_ui/08_full_comic.md
  - plans/image_generator/image_gen_ui/09_comic_edit_skill.md
---

# GOAL
Replace the fully command line tool with a small, locally published website.


# Agent Interaction
While the cli tool would have options to launch a codex session, this new interface is meant to work alongside a separate codex session. To this end, create a codex skill `/comic-edit` in which the user can say something like "Edit the Character image in panel 1 of 002_paperclips"

Website generation and regeneration actions invoke agents through non-interactive Codex sessions on the backend. The separate interactive Codex session is used for advanced editing and tweaks.


# PAGES

1. Comic Selection
    - gives user the option of editing an existing comic or starting a new one
    - each existing comic is rendered as a card showing its title and the last generated image
    - the user can click "Start New Comic" to go to "New Comic Selection" or click an existing comic to go to "Comic Editor"

2. New Comic Selection
    - Shows a list of all comics from `agent_docs\comic_notes\situations` which were NOT already used by a comic
    - clicking one starts that comic and goes to "Comic Editor"

3. Comic Editor
    - all-in-one ui for all stages of comic editing
    - General Layout:
        - left side of screen contains a card for each panel in a single, vertical list
            - at the bottom of the list is a "Full Comic" tile to show the finished comic
        - a top bar showing which phase the panel is on. The user may click on any earlier phase to go back to it.
            - phases include:
                - Panel Review
                - Background Generation
                - Character Generation
                - Speech
        - the rest of the display area is split into an "Image" panel and a "Compare" panel
        - the Image panel displays the content of the panel being editted. 
            - Depending on the phase, it can show one of the following:
                - text description from panels.json
                - background image
                - background + characters
                - background + characters + speech
            - an Approval button will approve the current stage of the current panel, moving to the next appropriate stage
                - after approval, advance to the same stage for the next panel
                - when all panels have been processed for the current stage, advance to the next stage for the first panel
                - after all panels complete the Speech stage, show the Full Comic tile
        - the Compare panel displays another image for comparison. The user has the following options
            - view background image
            - browse location reference images for current location
            - browse character reference images for characters in this panel


# Out of Scope for phase 1
- character masking
- sketch style


# Open Questions
# Subtask Plans

The user approved this breakdown. All nine MVP subtasks are implemented and confirmed Done by the user. MVP execution order is recorded in frontmatter. Each includes its own tests; there is no separate testing task.

1. [Local editor and comic browser](01_local_editor_and_comic_browser.md)
2. [Start a new comic](02_new_comic.md)
3. [Panel forms and approval navigation](03_panel_forms_and_approval.md)
4. [Background generation](04_background_generation.md)
5. [Character generation without mask review](05_character_generation.md)
6. [Speech generation](06_speech_generation.md)
7. [Reference comparison](07_reference_comparison.md)
8. [Full comic assembly and viewing](08_full_comic.md)
9. [Companion comic-edit skill](09_comic_edit_skill.md)

Deferred post-MVP follow-up: [Image history and restore](10_image_history_followup.md). The registry associates it with this parent because it lives in this folder, but it is not a requirement for MVP completion and is excluded from the MVP execution order.

## MVP verification

Parent integration verification on 2026-10-31:

- Comic regression suite: all 26 test files and 218 tests passed, including editor routes, generation jobs, approval progression, comparison, full-comic assembly, and existing CLI mask validation.
- Editor TypeScript check (`tsc -p tools/comic/editor/tsconfig.json`): passed.
- The full-comic fixture test exercises Panel Review → Background → Characters → Speech → Full Comic through rendered routes with stubbed generation and real PNGs. Existing skill validation and disposable-comic walkthrough evidence are recorded in task 9 and [the walkthrough](../../../deep_dives/comic_edit_walkthrough.md).
- No live model generation or browser session was exercised in this parent verification. No server was started and no real comic was changed. Optional visual review uses the user-managed `npm run comic:editor` server; see [local editor documentation](../../../deep_dives/local_comic_editor.md).

The MVP is ready for user review. Image history remains the separate post-MVP follow-up.

## 1. Open the local editor and browse existing comics

**User outcome:** Start the local editor, see comic cards with titles and latest generated artwork, and open an existing comic.

**Scope:** Add a local webserver entry point and minimal browser UI for the Image Creator. Keep this separate from the public static Astro site in `website/`. Read comics from `comic_src`, using `panels.json`, `status.json`, and existing artifact naming helpers. Show a useful placeholder when no artwork exists and readable errors for malformed comic data. Serve comic assets through paths restricted to the intended comic/reference roots. Document the user-run launch command; agents must not start long-running servers.

**Acceptance and testing:** With fixtures containing finished, unfinished, image-free, and malformed comics, verify the browser shows the correct cards and opens the selected comic without one malformed comic breaking the list. Verify asset requests cannot escape their allowed roots. Run focused route/data tests and the new UI's applicable build/type checks.

**Dependencies:** None.

## 2. Start a comic from an unused situation

**User outcome:** Choose Start New Comic, select an unused situation, and arrive at Panel Review after initial descriptions are generated.

**Scope:** Reuse `tools/comic/scaffold.ts` and the generation/validation behavior in `stages/panels.ts`. Match existing comics to situations through `panels.json.source`, using normalized paths. Invoke `codex.runNonInteractive` on the backend. Display pending, failure, and retry states, retaining the new comic folder when generation fails so retry resumes it rather than creating duplicates. Introduce the job interface reused by later generation actions; a page refresh must not launch another job. Serialize conflicting creation/mutation requests.

**Acceptance and testing:** With a fake Codex runner, select an unused situation and observe a new comic with populated panels. Used situations disappear from the list. Failed or invalid generation displays an actionable error, and retry uses the same comic. Repeated clicks/refresh do not create duplicate comics or duplicate jobs.

**Dependencies:** 1.

## 3. Edit and approve panel definitions

**User outcome:** Read and edit each panel through forms and approve panel descriptions in the agreed order.

**Scope:** Build the vertical panel list, Full Comic tile, phase bar, and description view. Provide forms for title and panel schema fields: dimensions/layout, background mode/reference/description/foreground, and character identity/action/mood/dialogue. Support editing the character entries within a panel. No website controls for adding, deleting, or reordering panels; no sketch-style controls. Use `tools/comic/panels.ts` validation and atomic saves. Preserve fields the UI does not edit. Reject conflicting saves instead of silently overwriting changes made by a separate Codex session. Read persisted files again on reopening/refreshing the comic.

Persist per-panel review acceptance through `status.json`. Approval advances to the same stage on the next panel; once all panels are approved, advance to the first panel of the next stage. Earlier phases remain accessible. Editing an earlier phase leaves later images and approvals intact, as requested; progression must not silently skip a requested revisit because later approvals already exist.

**Acceptance and testing:** Edit dialogue, staging, references, and layout, save, reopen, and observe the saved values. Invalid input preserves the last valid file and displays errors. An external edit causes a conflict rather than data loss. Approve multiple panels and observe the required panel/stage order after reload. Confirm earlier edits preserve downstream files and approvals.

**Dependencies:** 1, 2.

## 4. Generate, regenerate, and approve backgrounds

**User outcome:** Generate or regenerate the selected panel's background, inspect it, and approve it before moving on.

**Scope:** Reuse background prompts, reference resolution, sizing, and deterministic reference-image handling from `stages/background.ts`. Extract callable per-panel operations rather than running the terminal question loop in `stages/review.ts`. Use backend non-interactive jobs, with visible running/failure/retry states and disabled conflicting actions. Refresh image URLs after replacement so the browser displays the new output. Approval is an explicit browser action and persists separately from successful generation. Regeneration replaces the current result without an image-history UI and does not remove downstream images or approvals.

**Acceptance and testing:** Observe a generated background for the selected panel, retry a failed job, and verify refreshing during a job does not duplicate it. Reference-only mode performs its existing mechanical operation without a Codex image call. Approval follows the agreed order and survives reopening. Regenerating one background preserves other panels and later-stage artifacts.

**Dependencies:** 2, 3.

## 5. Generate and approve character scenes without mask review

**User outcome:** Generate or regenerate the background-plus-characters image and approve it using the same editor controls.

**Scope:** Reuse character references, full-scene prompts, dimensions, and artifact names from `stages/character.ts`. Provide an explicit MVP route from the generated full scene to the established background-plus-character artifact, without mask proposal or mask review. Keep no-character panels supported. Retain existing CLI mask behavior as its own workflow. Resolve the existing `characterValidity.ts` prerequisites through an explicit supported UI workflow mode so UI speech/stitch can consume approved MVP scenes without fabricating mask approval or weakening CLI mask validation. Earlier-stage edits preserve downstream work; do not inherit the CLI's destructive revisit/invalidation behavior. Use the shared job and approval UI.

**Acceptance and testing:** Generate a character scene with a fake runner and real image fixtures, inspect/approve it in the editor, and observe the established composite artifact ready for speech. No mask prompt or interactive Codex process is invoked. A no-character panel uses the background. Failure does not record approval. Verify existing CLI mask-validation tests still pass and later artifacts survive an earlier-stage edit.

**Dependencies:** 3, 4.

## 6. Generate and approve speech

**User outcome:** Generate speech from saved dialogue, inspect the complete panel, regenerate if needed, and approve it.

**Scope:** Reuse `stages/speech.ts` dialogue ordering, prompts, speech-layer filenames, and mechanical compositing. Expose per-panel operations independent of terminal prompts and interactive tweaks. Use the MVP character workflow established in task 5. Dialogue remains editable through panel forms; balloon dragging/resizing and direct speech-layer manipulation are outside the MVP. After approval of the final panel, open the Full Comic view and initiate assembly through task 8.

**Acceptance and testing:** Given approved character images and dialogue, observe a speech composite generated for the selected panel. Check dialogue reaches the runner in the saved order. Exercise silent panels, failed generation, regeneration, approval persistence, and transition from the last Speech panel to Full Comic. Missing prerequisites produce readable errors without advancing approval.

**Dependencies:** 5.

## 7. Compare backgrounds and existing references

**User outcome:** Compare the current image with its background, location references, or character references without losing editor context.

**Scope:** Complete the Image/Compare split. Resolve references using the existing background and `stages/character_references.ts` mapping logic. Restrict reference browsing to existing files under `agent_docs/comic_notes/reference_images`, filtered to the current location and cast. Provide reference selection, loading/empty/missing states, and independent comparison navigation. No reference creation or generation.

**Acceptance and testing:** With panels using different locations and casts, switch panels and compare options and observe the correct images. Verify comparison selection does not alter panel data, approval, or the current editing phase. Missing references display an actionable message while the current panel remains usable.

**Dependencies:** 3, 4, 5. Can be implemented before task 6 once these prerequisites are ready.

## 8. Assemble and view the full comic

**User outcome:** Finish Speech review, see the assembled comic, and rebuild it after intentionally revisiting panels.

**Scope:** Reuse `stages/stitch.ts` layout and `stitchComic` to write and display `comic_full.png` in the comic's existing disk folder. Expose assembly as a backend action with visible progress/error/retry and an explicit rebuild action. Complete final status persistence without invoking terminal final-touch prompts or interactive agents. Preserve the established layout and resolution; no new layout designer or export formats. The Full Comic tile remains accessible before completion with an informative pending state. An existing full comic remains intact if a rebuild fails.

**Acceptance and testing:** Assemble real fixture panel images and verify the displayed output has the expected panel placement and dimensions. Complete the browser approval flow from Panel Review through Full Comic using stubbed generation. Reopen the finished comic and observe its image/status. Missing panel images produce a readable error and preserve any previous full comic; retry succeeds once inputs are available.

**Dependencies:** 6. Task 7 must also be complete before the MVP is considered ready for review.

## 9. Add the companion `/comic-edit` skill

**User outcome:** In a separate interactive Codex session, request an advanced edit by comic, panel, and image stage, then see the result when refreshing the local editor.

**Scope:** Create a repository skill under `.agents/skills/comic-edit/` using the skill-creator workflow when implementing this task. Document the resolved comic paths, panel-number convention (user-facing panel 1 maps to artifact index 0), stage artifacts, MVP/CLI character workflow distinction, and persisted state rules. Support ordinary requests such as editing the character image in panel 1 of `002_paperclips`. Ask for clarification only when the target is ambiguous. Respect the agreed preservation of downstream work; tell the user which stages they need to revisit. The website never launches this interactive session.

**Acceptance and testing:** Walk through a representative edit request against a disposable fixture comic, verify the intended panel/stage is selected, unrelated artifacts survive, and refreshing the editor shows the updated image or panel data. Exercise an ambiguous target and verify clarification occurs before edits. Validate the skill using the skill-creator's prescribed checks.

**Dependencies:** 3, 5, 6, 8, so the skill documents the actual implemented contracts.

## Follow-up: Generated-image history and restore

**User outcome:** Browse earlier generated versions and restore a selected version.

**Scope:** Separate post-MVP plan for version retention, thumbnails, version metadata, and restore behavior, including how restoration interacts with approval and downstream work. Registered in [the follow-up plan](10_image_history_followup.md); excluded from MVP completion criteria.

**Acceptance and testing:** Regenerate a panel several times, browse prior versions, restore one, and verify the editor and persisted artifact show the selected version after reopening. Define approval/restore expectations in that follow-up plan before implementation.

**Dependencies:** Completed MVP generation and persistence contracts.

# Answered Planning Questions

1. **Creating and editing panel content:** How does selecting a situation produce `panels.json`? Should users edit panel descriptions, dialogue, staging, characters, and locations in the website, through the separate Codex session, or both? Can panels be added, removed, or reordered?

    Answer: 
        - there is existing code which generates the initial panels.json
        - while the user MAY edit panels.json directly, the preferred way is for them to edit the panel data on the site. This means we'll need forms for the different parts of the panel definition
        - adding/reordering panels will not be a feature of the website. That will require a separate codex session, or editting the panels.json file directly

2. **Generating and retrying images:** How should users start background and character generation, request changes, and retry failed generations? Should the website provide editable instructions, progress and error messages, and a history of generated versions that users can restore? Which actions belong to `/comic-edit`?

    Answer: Include a "Regenerate" button that will cause the agent to regenerate the current images. The history idea is good but too complex for the MVP. Add that as a followup plan.

3. **Adding speech:** How is dialogue entered and assigned to speakers? How are speech balloons positioned and adjusted, and how should users fix text overflow or balloons covering artwork? Which of these controls should be available in phase 1?

    Answer: Code for this already exists. The user won't directly be able to manipulate speech balloons in the MVP.

4. **Assembling and exporting the comic:** How are completed panels arranged into the full comic, including gutters and any title? Should layout be automatic or editable? What final files should users be able to download, and at what dimensions or resolution?

    Answer: Code for this already exists. The comic files exist on disk within `comic_src`. This is a locally running webserver so access to the local disk is permitted.

5. **Saving and resuming:** Should edits, generated images, approvals, and the current editing phase save automatically? Where should this state live, and what should users see when reopening a partially completed comic?

    Answer: State is determined by panels.json and status.json within the comic folder in comic_src.

6. **Revising earlier phases:** When an approved panel description or background changes, what happens to later images, speech, and approvals? Should later stages be marked as needing review, regenerated automatically, or handled another way? Should previous results remain recoverable?

    Answer: Leave them as is. The user is responsible for going through the stages again.

7. **Setting up references:** How are character and location references selected or created for a new comic? Can the website add or generate missing references, or must they already exist before editing begins?

    Answer: Reference images must previously exist in `agent_docs\comic_notes\reference_images`

8. **Reusing existing CLI functionality:** Which of the capabilities above already exist in the CLI and should be exposed through the website? Which should remain the responsibility of the separate Codex session, and which require new implementation?

    Answer: 
        - Responsibility of website: viewing the current images, editting the panel data as stored in panels.json, letting codex generate the current image
        - Responsibility of the codex session: Advanced editting and tweaks.
