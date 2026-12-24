---
status: Ready for Review
subtask_of: plans/december_2026/carosel_export/plan.md
---

# GOAL
The carosel images need to be 16:9 ratio. We need an editor so we can either crop or resize

# Detail
- Upon clicking "Generate Carosel Images", the user is taken to a new page which shows each carosel image.
- Each image shows its aspect ratio. If it is already 16:9, no other action is needed
- Otherwise, the user can drag a 16:9 rectangle over the image to crop it
- There will also be a "force 16:9" which resizes the image to be 16:9, which will change the aspect ratio.
- Under each button is an "Approve" button, which if pressed with replace the original image with the cropped or resized version

## Research

The Full Comic form already generates row PNGs and replaces the previous export as a set. The editor routes can render pages and return PNGs directly, so the export directory can remain the source of truth for review and approval.

## Implementation Plan

- Redirect successful generation to a dedicated review page. Show each row's dimensions and aspect ratio.
- Offer a movable, aspect-locked crop and a separate stretched preview. Save the selected transformation in place on approval after checking that the row is still current.

## Testing Plan

- Follow the Full Comic form through export and review using disposable PNG fixtures. Compare crop pixels and resize dimensions, and check that opening the page leaves the files untouched.
- Exercise exact-ratio rows, invalid crop coordinates and approvals from a stale page. Verify the crop overlay and controls in a browser when available.
