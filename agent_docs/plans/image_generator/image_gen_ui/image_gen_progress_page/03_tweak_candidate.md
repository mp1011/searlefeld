---
status: Done
subtask_of: plans/image_generator/image_gen_ui/image_gen_progress_page/plan.md
---

# Tweak a candidate image

## Goal
From the candidate review page the user can press [Tweak], describe the changes they want in a text box, and get a new candidate produced by a non-interactive agent that sees the original prompt, the candidate image and their request.

## Context
- Builds on candidate review in [02](02_candidate_review_accept_reject.md) and prompt recording in [01](01_progress_page_details.md).
- Decided: Tweak is offered for every candidate, including mechanical (cropped/copied) results; for those the agent edits the candidate image.
- Must use `codex.runNonInteractive` with the candidate attached as an input image the way existing prompts reference images (see `characterPrompt`, `backgroundPrompt`). Never an interactive session.

## Requirements
1. Candidate page has a [Tweak] button revealing a labelled textarea and Submit (works without client JS, e.g. a `<details>` form); empty requests are rejected with a readable message.
2. Submitting starts a new non-interactive job for the same comic/panel/kind whose prompt combines the original prompt, the candidate image path and the user's text; the new prompt is shown on the progress page.
3. The prior candidate stays unmodified until the new one succeeds; on success the new candidate replaces it and review repeats (Accept/Reject/Tweak again). On failure the user can retry or reject, and the previous candidate is not lost.
4. Dimension/decode validation applies to the tweaked output as it does to normal output; the tweak text is escaped everywhere it is displayed and passed to the agent as data under a clear label.
5. Tweak is shown for all candidates, whether agent-generated or mechanical.
6. Accept after tweaking publishes only the latest candidate; Reject discards it and leaves the original artifact.

## Implementation Plan
Add `POST /jobs/:id/tweak` taking `request`. Add a `tweakPrompt(original, candidatePath, destination, request)` helper per stage (or generic in `editor/`) and a job `tweaks` count/history in `editor-job.json`. Reuse produce/publish from 02.

## Testing Plan
- Fake runner records the prompt it receives: after Tweak with text "make the lamp blue", assert the recorded prompt contains the original prompt, the candidate path and that text, and that the runner was non-interactive.
- Assert the page after tweak shows the new prompt and, once done, the new candidate with all three buttons; the published artifact is unchanged until Accept.
- Empty tweak: assert a readable error and no job started.
- Failing tweak runner: assert the previous candidate is still reviewable and Retry/Reject are offered.
- Tweak then Accept: artifact equals the tweaked image. Tweak then Reject: artifact equals the original.
- HTML-special characters in tweak text are escaped on the page.

## Verification Plan
`npx vitest run tools/comic/tests` and the editor tsc check pass; manual review via the user-run server on a disposable comic.
