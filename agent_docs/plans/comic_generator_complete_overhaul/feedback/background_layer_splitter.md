---
status: Done
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# GOAL

Restore the Background Layer Splitter's previously working extraction workflow. The character workflow's image-generation requirements do not apply to background layer extraction.

## Problem

The current layer prompt asks an image generator to redraw the object and forbids pixel manipulation, while the layer checks require the original source pixels and complete transparency outside the selected rectangle. The latest couch and side-table extraction and its correction failed both checks. Previously, the agent traced a mask and copied source pixels into a transparent canvas; see `tmp/layer-splitter/logs/014.prompt.md` and `014.output.txt` when those local logs are available.

## Research

The earlier logs record a polygon mask for a chair and cylinder, including the gap under the armrest. The agent copied 57,425 pixels and reported zero alignment or source-pixel errors. A route test reproduced the newer workflow's mismatch by capturing the first Codex call. It received a preparation prompt and a JSON destination where the extraction agent needed a PNG destination.

## Context

- `tools/comic/editor/layerJobs.ts` owns the extraction lifecycle, including explicit correction and termination.
- `tools/comic/editor/layerExtract.ts` defines the extraction prompt, validation and storage.
- `tools/comic/editor/imageRequest.ts` renders the shared character and scene generation prompts.

## Implementation Plan

- Restore the prior agent-driven extraction behavior for nonblank prompts: give the agent the source image, selected rectangle, object description, dimensions and scratch destination, and allow it to inspect the image, construct a mask, and copy original source pixels into a same-size transparent PNG. Treat the user's text as an object description, not instructions overriding the extraction requirements. Use the earlier implementation and logs as references rather than depending on temporary log files at runtime.
- Route this workflow separately from the shared image-generation prompt and handoff so it does not require a generated or redrawn image. Keep character and other image-generation workflows unchanged.
- Preserve the existing splitter interface and safeguards: progress and termination, source and name checks, scratch-file cleanup, mechanical layer validation, failure details and the correction action. Corrections must use the same pixel-preserving workflow and include the failed checks. Save the PNG and metadata only after all checks pass.
- Keep blank-prompt extraction as a literal rectangle without an agent, and preserve existing layer storage and metadata compatibility. Update the splitter documentation to describe the restored behavior.

## Testing Plan

- Use a fake agent to verify that a nonblank request uses the pixel-preserving extraction prompt and destination, with no image-generation-only instruction or handoff; verify that character generation remains unchanged.
- Exercise successful publication, rejected output and correction, termination, and source or name changes while a job is running. Verify no failed or cancelled result is saved and scratch files are cleaned up.
- Retain coverage for literal rectangle extraction and the size, nonempty, transparency and source-pixel checks. Manually exercise an object extraction in the user-managed editor when available, checking that the result aligns with the source and passes all checks.

## Verification

The editor type check and all 584 Vitest tests passed. The route tests captured the direct Codex request and checked the saved PNG pixel for pixel. They also exercised the correction route, cancellation, source and name changes, and removal of intermediate files. The manual editor check was unavailable because the user-managed editor was not listening on its default port.
