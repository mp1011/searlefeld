---
status: Cancelled
subtask_of: plans/image_generator/pixel_preservation/plan.md
---

# Composite only within an approved mask

## Goal
The user can produce a mechanically extracted cutout and composite preview from approved inputs, with a report proving zero background pixel changes outside the approved boundary.

## Context
Depends on `01_mask_review.md`. Existing `layers.ts` resizes inputs and uses general alpha compositing. Add a strict bounded path without changing speech-layer behavior. Reuse the previous subtask's artifact and approval contract.

## Requirements
1. Require current approval of the exact background, source, and mask. Reject missing or stale approval.
2. Reject incompatible dimensions and unsupported color/pixel representations instead of silently changing the background.
3. Extract source pixels mechanically; do not regenerate or chroma-key them. Keep the cutout and final lossless PNG inspectable.
4. Support configurable inward feathering with zero influence outside the approved region, including holes and image borders.
5. Verify exact decoded RGBA equality outside the approved boundary and report the changed-pixel count. Reject outputs with a nonzero count before acceptance.
6. Present the composite for a separate visual review; allow returning to mask critique. Mask approval must not automatically accept the composite.
7. Keep optional foreground occlusion within the bounded composition contract; restoring the background must never introduce changes outside the permitted region.

## Implementation Plan
Add strict image decoding/validation and a bounded compositor. Start output as a copy of decoded background pixels and change only positive-mask pixels, accounting explicitly for source alpha and inward feathering. Provide a separately callable preservation checker, and extend the standalone review entry point to produce and review composites. Persist a report tied to input/output digests. Revisions invalidate the previous cutout, report, and composite acceptance. Do not add AI seam repair in this subtask; route seam feedback to mask revision or source replacement.

## Testing Plan
Use a patterned background and a source that differs everywhere. Assert exact outside-region equality and expected interior/blended pixels. Cover hard edges, inward feathering, holes, disconnected regions, border-touching masks, empty/full masks, transparent source pixels, malformed inputs, stale approval, and foreground occlusion. Deliberately corrupt one outside pixel and ensure the checker rejects it. Exercise separate composite acceptance and return-to-mask review with scripted terminal input.

## Verification Plan
Run focused new suites and existing layer/character/speech regressions. Produce a composite using the standalone entry point, inspect seams and shadows, and record the zero-change report plus actual commands/results. Human visual quality and pixel preservation must both be verified.

## Research and implementation results

The previous subtask already supplies binary pixel spans and exact mask/overlay approval bindings. Added `tools/comic/boundedComposite.ts` for strict PNG decoding, inward Manhattan-distance feathering, mechanical cutout extraction, source-alpha blending, binary foreground restoration and independent decoded RGBA preservation checks. Added `tools/comic/compositeReview.ts` for digest-bound reports and separate acceptance; extended the standalone mask-review command with optional feather/foreground arguments. Mask revisions invalidate the active composite pointer. Existing character/speech layering remains unchanged.

The observable tests use real patterned PNGs, decoded output pixels, report files and scripted terminal choices. Both new suites were first run against throwing scaffolds and failed for unimplemented behavior, then passed after implementation. No TaskCreate/TaskUpdate tools or verify/run skill were available; progress was tracked through commentary and verification used the actual CLI process and image viewer. No heavy suite is configured.

## Verification results

- Node v22.16.0 runtime: `node node_modules/vitest/vitest.mjs run tools/comic/tests` passed 17 suites / 142 tests before the final additional lifecycle/foreground cases; final totals recorded below.
- `node node_modules/typescript/bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck tools/comic/boundedComposite.ts tools/comic/compositeReview.ts tools/comic/maskReviewCli.ts` passed.
- `node node_modules/tsx/dist/cli.mjs tmp/verify-bounded.ts` created a patterned 320x240 background and synthetic source with a figure, internal hole and contact shadow. It preapproved a deterministic mask through the real mask-review API, spawned the actual standalone CLI with `--feather 2`, quit, resumed, separately accepted, and validated acceptance. Segmentation was stubbed; no live Codex call or production-art visual-quality claim is made.
- Inspected both saved composite and transparent cutout using the image viewer: the checkerboard remains visible through the hole, the silhouette has an inward-softened edge, and the contact shadow remains attached below the figure. Synthetic visual quality is acceptable for this mechanical fixture; production art still requires human visual review.
- Saved report: `tmp/bounded-verification/review/composites/composite-K7G31O/preservation.json`: **0 changed pixels / 64,351 outside pixels**. Background SHA-256 `588eeee8607149a3b228f2e43f348d7f4676c8fbe30b2ba4ec3f9d37f5fb5bec`; composite SHA-256 `dadec0668c679dfaa6fdc3f8aa080955212b899959be22f212f4f6a80d32501a`. These local verification artifacts and CLI transcripts are retained under ignored `tmp/`.
- Final regression run passed **17 suites / 144 tests**, including existing layer/character/speech regressions and both new suites. Type checking including the new tests passed. `git diff --check` passed for tracked changes. The structure generator ran successfully (+0/-0); it does not index the currently untracked implementation files, so there were no new summary placeholders to fill.
