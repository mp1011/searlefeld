---
status: Not Started
---

# GOAL
Allow the user to revert any panel character detail image to an earlier version or discard the image entirely.

# Acceptance Criteria
1. Any time a "background_and_character.png" is replaced for a panel, save the old one in a "backups" subfolder within the panel folder
    - give the file an incrementing two digit prefix (like 00_background_and_character.png)
2. Allow these backup images to be chosen in the comparison panel
3. Add a button "Revert to Earlier" which takes the user to a page where they can select a backup image, compare it to the current image, and choose to revert
    - this contains a checkbox asking the user if they want to completely discard the current image, or save it to the backups folder as well


