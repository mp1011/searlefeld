---
status: Ready for Review
subtask_of: plans/comic_generator_complete_overhaul/feedback/plan.md
---

# GOAL
Do not ask the user for image prompt review, except during the panel detail phase. It's currently being used for ALL image requests.
## Research

The browser editor already starts sketch generation directly. Speech image edits, layer extraction and character silhouettes still pause after preparing their requests. Panel Detail has its own prompt editing and submission flow.

## Implementation Plan

Run prepared requests directly outside Panel Detail. Keep image validation, candidate handling, and the explicit action to retry a failed layer check. Resume old Speech prompt-review jobs at their candidate so the user can retry the tweak.

## Testing Plan

Submit the editor forms with recording launchers and check the number of generation calls, job states and saved PNGs. Exercise failed generation, stale source files, layer correction and the Panel Detail review boundary.
