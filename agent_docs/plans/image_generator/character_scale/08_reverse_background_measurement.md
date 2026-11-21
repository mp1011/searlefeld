---
status: Done
subtask_of: plans/image_generator/character_scale/plan.md
---

# Reverse Background Measurement

## Goal
On the Background Measurement page the user can dial in the floor scale by sizing reference characters. They drag a character to a spot, resize it until it looks right for that spot, and repeat. "Estimate Floor from Character Positions" then fits the floor to those sizes and fills the result in as an unsaved draft.

## Context
- Parent: `agent_docs/plans/image_generator/character_scale/plan.md`. Builds on `03_background_reference_character.md` (reference characters, `silhouetteBox`) and `04_ai_floor_estimate.md` (unsaved-draft pattern, `origin`).
- Page code: `tools/comic/editor/floorScale.ts` (page and browser script). Shared pure maths: `FLOOR_MATH` in `tools/comic/floorScale.ts`.
- Reference characters stay a viewing aid and are **never persisted**. Their sizes only feed the estimate.
- First pass is **standing pose only**: the sitting pose is not part of the estimate (sitting references may still be added and dragged, but they are ignored by the fit).
- Geometry facts that drive the design (verified in `FLOOR_MATH`):
  - px/cm at a point is `k × (distance from the point to the horizon)` when calibrated. In the uncalibrated fallback it is proportional to `1/widthCm`. `depthCm` has no effect on it.
  - The horizon comes from the quad's vanishing points, so changing where the horizon sits means changing the quad corners, not the cm values.

## Requirements
1. **Scale factor label.** Each reference's label also shows its scale factor: its current pixel height divided by the pixel height the saved or draft scale predicts at that anchor (1.00 = exactly as predicted). It updates live while dragging.
2. **Size handle.** Each reference has a drag handle (bottom-right of its box) that resizes it. The bottom-centre pixel stays fixed and the aspect ratio is kept. The result is stored as an optional per-reference `heightPx` override, in page memory only. Dragging the character afterwards keeps the override height, so the user can place a character and size it independently of the floor scale. A "Reset size" control clears the override.
3. **Estimate button.** "Estimate Floor from Character Positions" is always visible. With no standing reference characters it does nothing except show "Add at least one standing reference character first." With no quad defined it shows the existing "define the floor first" message.
4. **Fit, one reference.** Only `widthCm` is fitted, so that the predicted height at that anchor equals the reference's height. The quad and any vertical reference are untouched.
5. **Fit, two or more references.** If the anchors' horizon distances are not all within 1 px of each other, fit a vertical reference scale `k` and a far-edge shift `t` (the far corners slide along their side edges, so the horizon moves), minimising the sum of squared relative errors. The result replaces the vertical reference with a synthesised one and applies the shifted quad. If the anchors share one depth, fall back to the one-reference fit and say so.
6. **Result is a draft.** The fit fills the corner handles, the cm inputs and the vertical reference, marked "Estimated from characters — not saved". Nothing is written until the user clicks Save (saves record `origin: "human"`). The page then shows, per reference, the residual (percent difference between the user's size and the fitted prediction).
7. **Invalid fits.** The fitted scale must pass `validateScale`. If it doesn't (for example the shifted quad becomes non-convex), the draft is not applied and the page explains which constraint failed.
8. Estimating works whether or not a scale file already exists. It never changes the saved file.

## Implementation Plan
- **Shared maths in `FLOOR_MATH`** (so the browser and tests use identical code):
  - `scaleFactor(s, anchor, heightCm, heightPx)`: `heightPx / (heightCm × pxPerCmAt(s, clampBelowHorizon(s, anchor)))`.
  - `fitFloor(s, obs)` where `obs` is `[{ anchor, heightCm, heightPx }]`. It returns `{ scale, residuals, mode }` (mode: `width`, `calibrated`, or `same-depth`) or `{ error }`.
    - Measured px/cm `m_i = heightPx_i / heightCm_i`.
    - One reference or same depth: `widthCm' = widthCm × predicted_i / m_i` (average in log space).
    - Several depths: for a trial shift `t`, build the shifted quad, get the horizon distances `d_i`, and solve `k` in closed form (`k = Σ(d_i/m_i) / Σ(d_i/m_i)²`). Search `t` over a bounded range (±50% of the quad's height) with a coarse grid then golden-section refinement, keeping the lowest squared relative error. Synthesise `verticalRef` (base at the lowest anchor, a fixed 100 cm, top straight above it at the length that gives `k`).
  - Expose through the `new Function` export in `tools/comic/floorScale.ts` alongside the others.
- **Page script (`editor/floorScale.ts`):** add the size handle, the per-reference `heightPx` override, the scale-factor label, the button wiring, and the residual display. Reuse the draft marker from subtask 04.
- Keep each file under the monolith limit. If the page script grows too large, move the new pieces to a sibling module.

## Testing Plan
- `scaleFactor`: equals 1 when `heightPx` equals the predicted height, and 2 when it is doubled.
- `fitFloor`, one reference: after fitting, `silhouetteBox` at that anchor returns the reference's height (±0.5 px), and the quad is unchanged.
- `fitFloor`, several depths, synthetic scene: build a known quad and vertical reference, compute exact heights for three anchors, then start from a perturbed quad and `k`. The fit recovers heights to within 1 px at every anchor.
- Same-depth anchors fall back to the one-reference fit with mode `same-depth`.
- A fit whose shifted quad would be non-convex returns an error and no scale.
- Resize maths: dragging the handle keeps the bottom-centre pixel fixed and the aspect ratio unchanged.
- Page render: the HTML contains the estimate button with and without a scale file, and the "add at least one standing reference character" message path exists.

## Verification Plan
- `cd website && npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- The user adds Ailan and Roko at the couch, drags one far and one near, resizes each to look right, and clicks Estimate. The draft quad and vertical reference make both characters sit close to the sizes chosen, and the label shows scale factors near 1.00.
