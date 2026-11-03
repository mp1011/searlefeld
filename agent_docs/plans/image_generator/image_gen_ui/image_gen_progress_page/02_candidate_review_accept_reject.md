---
status: Done
subtask_of: plans/image_generator/image_gen_ui/image_gen_progress_page/plan.md
---

# Candidate image review: Accept and Reject

## Goal
When a generation job finishes, the user sees the new image on the waiting page and chooses [Accept] (keep it, return to the comic editor) or [Reject] (discard it, return to the editor with the previous image untouched).

## Context
- Today a successful job publishes straight over the current artifact (`00_background.png`, character scene, speech composite) and redirects to the editor (`actions.ts` `GET /jobs/:id`). Accept/Reject needs a held "candidate" that is not published until accepted.
- Publication logic (dimension/digest checks, atomic writes, `00_ui_character.json` provenance record) lives in each stage operation; the candidate flow must reuse it rather than duplicate it.
- Existing contracts that must hold: generation never writes approval; regeneration keeps downstream artwork and approvals; failures keep the previous image; single-process generation lock.
- Depends on the job fields from [01](01_progress_page_details.md).

## Requirements
1. Successful background/character/speech jobs move to a new persisted state `awaiting_review` with the candidate stored in the comic folder (e.g. `.candidates/<kind>-<panel>.png`) and the current artifact unchanged.
2. The waiting page for `awaiting_review` shows the candidate image (cache-busted) and Accept and Reject buttons (POST forms, same-origin checks); the generation lock stays held until resolved.
3. Accept publishes the candidate through the stage's existing validated publish path (re-checking that inputs did not change), clears the candidate, marks the job `succeeded`, and redirects to the editor panel/stage. It never records approval.
4. Reject deletes the candidate, leaves the artifact and approvals untouched, marks the job settled and redirects to the editor.
5. Restart of the editor with an `awaiting_review` job keeps the candidate reviewable (not marked failed); refresh never launches a job; double-submit of Accept/Reject is idempotent.
6. Mechanical (cropped/copied) results go through the same review.
7. Stage-4 shows the candidate served only through confined asset routes.

## Implementation Plan
Split each stage operation into `produce(candidatePath)` and `publish(candidatePath)` (the existing validate+rename tail). `EditorJobs.generate` calls `produce`, stores the candidate path and sets `awaiting_review`; new `accept(id)` / `reject(id)` methods call `publish` / delete. Add routes `POST /jobs/:id/accept` and `/reject`, and a `candidateView` in `editor/progressView.ts`. Update `local_comic_editor.md`.

## Testing Plan
- Generate a background with a fake runner writing a real PNG: assert the job page shows the candidate image URL, both buttons, and that `00_background.png` bytes are unchanged.
- POST Accept: assert artifact bytes equal the candidate, candidate removed, redirect to the editor, `status.json` accepted unchanged.
- POST Reject: assert artifact bytes unchanged, candidate removed, redirect, new generation allowed.
- Repeat for character and speech; for a no-character panel; for reference-only background.
- Change `panels.json` between generation and Accept: assert a readable error and no publication.
- Construct a new `EditorJobs` over a folder with an `awaiting_review` job: assert it remains reviewable.
- Double POST Accept: second call does not corrupt or error destructively.

## Verification Plan
`npx vitest run tools/comic/tests` and the editor tsc check pass; manual review via the user-run server on a disposable comic.
