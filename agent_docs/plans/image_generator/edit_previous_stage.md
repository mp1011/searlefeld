---
status: Ready for Review
---

# GOAL
Give the user the option of revisiting a previously approved stage in the comic generation process.

This includes returning to previous stages or previous panels. 

# IMPLEMENTATION
- `tools/comic/revisit.ts`: `offerRevisit` runs at the start of `dispatch` (skipped before any stage is approved). Enter continues; `r` lists approved stages, and for stages 4-6 optionally a single accepted panel.
- Whole-stage revisit rewinds `stage`/`completed`/`accepted` to that stage; panel revisit un-accepts only that panel in that and later per-panel stages.
- The stage in progress is also listed when it is per-panel and already has accepted panels; only its panels (not "whole stage") are offered.
- Tests: `tools/comic/tests/revisit.test.ts`.
