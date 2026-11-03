---
status: In Progress
---

# Immediate: fix the failing automation(s)

## Goal
Make every automation below pass. The Work script marks this plan Done and clears it once they all do; do not change its status or edit this file.

## AUTOMATION: Plan Drift Check
Command: `Plan Drift Check`

```
Plan files with missing/incorrect subtask_of in plan.md folders (3):
  ! plans/image_generator/pixel_preservation/03a_reviewed_character_generation.md is in a folder with plan.md but missing or incorrect subtask_of (expected "plans/image_generator/pixel_preservation/plan.md")
  ! plans/image_generator/pixel_preservation/03b_resume_and_invalidation.md is in a folder with plan.md but missing or incorrect subtask_of (expected "plans/image_generator/pixel_preservation/plan.md")
  ! plans/image_generator/pixel_preservation/03c_revisit_and_downstream.md is in a folder with plan.md but missing or incorrect subtask_of (expected "plans/image_generator/pixel_preservation/plan.md")
```

