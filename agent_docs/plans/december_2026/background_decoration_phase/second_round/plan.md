---
status: Ready for Review
plan_order:
  - plans/december_2026/background_decoration_phase/second_round/01_create_and_resume.md
  - plans/december_2026/background_decoration_phase/second_round/02_generate_and_approve.md
  - plans/december_2026/background_decoration_phase/second_round/03_publish_all.md
  - plans/december_2026/background_decoration_phase/second_round/04_retire_background_adjust.md
---

# GOAL
The Background Adjust was designed to modify the panel images.
However, for even better consistency, we should think about this in terms of making modified source background images.

# Acceptance Criteria
1. Remove "Background Adjust" as a comic generation step
2. Instead, add a new menu option to the home page: "Create Modified Backgrounds"
3. This takes the user to a new page, where they will select a series of background images.
4. Once the source images are selected, the user can enter prompts to modify them.
    - as in the original design, there will be both a "global prompt" and a "single image prompt"
    - we will NOT have a "modify remaining images button"
    - the image prompt is designed to preserve the size, angles, and positions of the original image so that the existing poses and measurements will still apply
5. The user can approve or regenerate any of the individual backgrounds
6. Approval makes a view available as a visual reference for generating other views in the set. Use approved views to maintain consistency in decoration choices and placement across camera angles.
7. Give each view a "Use previous image as context" checkbox. When checked, edit its latest generated image if available. Otherwise edit its original source. In either mode, use the other approved views as consistency references.
8. Regenerating a view requires approval of its new preview. Keep every other view's existing approval, even if it used an earlier version as a reference.
9. Persist one active unpublished set across page closes, including selected sources, set name, prompts, generated previews, checkbox settings, and approvals. Restore it when the user returns.
10. Enable "Publish All" only when every selected view is approved. Publish the set together, copying each source's poses and measurements to its new background.
11. Use the set name for both the subfolder under each source's directory and the suffix before the filename extension. For example, publishing `apartment/sofa.png` in the `holiday` set writes `apartment/holiday/sofa_holiday.png`. Overwrite matching outputs when publishing with the same name.
12. Clear the active draft only after the entire set publishes successfully. Reopening the page then starts a fresh set. If publication fails, retain the draft and approvals for retry.

## Combined verification — 2026-12-20

All four existing subtasks are Ready for Review. Verified the combined implementation: draft persistence, individual generation and approvals, approved peer references, publication with metadata and retry retention, and retired-stage compatibility are covered by route and rendering tests.

The full Vitest run passed 675 of 677 tests in the sandbox. The two CLI failures were Windows user-profile lookup restrictions; both affected files passed outside the sandbox (10 tests). Editor TypeScript checking passed. Checks used the bundled Node runtime with its directory on PATH. Project structure regeneration reported no changes.

No live image generation or browser visual review was performed. Geometry preservation still requires visual review of generated previews. Publication retains the approved draft for retry on failure but is not an atomic multi-file transaction.
