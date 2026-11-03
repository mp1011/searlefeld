---
status: Ready for Review
subtask_of: plans/image_generator/advanced_image_editing/plan.md
---

# Region editor: Fix Seams

## Goal
After a region edit is pasted in, the user can choose **Fix Seams**. The agent smooths the visible join between the new region and the original image, and the user reviews the result again with Accept / Reject / Fix Seams.

## Context
- Parent: [plan.md](plan.md). Depends on [06a_region_edit.md](06a_region_edit.md).
- The prompt is generated automatically (no user text needed). It names the composited image and the region box, and asks only for blending the border between them.
- To keep the rest of the image intact, paste back from the agent's output only a band around the region border (the box expanded by a margin, minus an inner box). The implementer chooses the margin. Everything outside the band stays byte-identical to the candidate before the fix.

## Requirements
1. "Fix Seams" is offered only while a region-edit candidate is held.
2. Fix Seams runs with an auto-generated prompt that names the candidate image and the region, and needs no user input.
3. The result replaces the held candidate only on success. On failure the previous candidate is kept and the error is shown.
4. Pixels outside the seam band are unchanged. The user returns to Accept / Reject / Fix Seams and may run Fix Seams again.
5. Reject after any number of seam fixes discards the edit, keeps the original image, and returns to the drawing step with the region pre-selected.

## Implementation Plan
Add a seam-fix action on the held region-edit job. Reuse the tweak-style mechanism from `runTweak` (run on a working copy, swap it in on success), then paste back only the band.

## Testing Plan
A region-edit candidate is held (red outside, blue inside the box); the fake Codex writes solid green:
- POST Fix Seams: the recorded prompt names the candidate path and the box and contains no user-supplied text. The new candidate is green only within the seam band, red outside it and blue deep inside the region.
- Run Fix Seams twice: both succeed. After Accept, the published image equals the latest candidate.
- The fake Codex fails: the candidate bytes are unchanged, the error is shown, and Fix Seams is still offered.
- The Fix Seams control is absent for a normal (non-region) held candidate.

## Verification Plan
`npm test` and `npm run comic:editor:check` pass. Manual: make a region edit with a visible seam, run Fix Seams, inspect the border, and accept.
