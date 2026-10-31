---
status: Cancelled
subtask_of: plans/image_generator/composite_approach/plan.md
---

> **Cancelled:** method proved untenable.

# Foreground mask so background objects can sit in front of characters

## Goal
When a background contains objects meant to be in front of a character (a sofa back, a counter, a plant), the user can have those objects drawn over the character in the composite, so the character appears to stand behind them.

## Context
- Complication from `plan.md`: "the background may include objects meant to be in front of the characters … solve this with some kind of mask".
- Depends on [character_layer.md](character_layer.md) (the overlay step).
- Mask file: `##_foreground_mask.png`, greyscale — white where the background should cover characters, black elsewhere.
- Proposed generation: an optional per-panel field in `panels.json` (e.g. `background.foreground`: text naming the foreground objects; absent = no mask). When present, Codex is given `##_background.png` and asked for a black/white mask of just those objects. The user reviews it with the usual continue/tweak/retry menu. Implementer may refine (e.g. allow hand-editing the PNG).
- Composite order becomes: background → character layer → background re-drawn through the mask.

## Requirements
1. `panels.json` can name foreground objects for a panel; `panels.ts` validates/loads it and the panel-description prompt mentions it.
2. A mask step generates `##_foreground_mask.png` for panels with foreground objects, with review/retry.
3. The character composite applies the mask: in masked areas the background pixel wins over the character pixel; elsewhere unchanged.
4. Panels without foreground objects behave exactly as before.
5. The speech layer is still drawn on top of everything.

## Implementation Plan
Extend the `panels.ts` schema; add a mask helper to `layers.ts` (`sharp` alpha join of background with mask); add generation to the background or character stage (implementer's call, document it); recomposite when the mask changes.

## Testing Plan
- Unit: blue background, red 4x4 character square, mask covering half the square → pixels inside the mask are blue, square pixels outside the mask are red.
- Unit: no mask file → output identical to the plain composite.
- `panels.ts` tests: a panel with and without the foreground field loads; a malformed value is rejected with a clear error.
- Stage test with fake Codex writing a mask: the composite reflects it.

## Verification Plan
- `npm test` and `scripts/work_dot_bat/run-checks.sh` pass.
- Manual: a strip with a foreground object; open the composite and confirm the character is occluded by it.
