---
status: Done
---

# GOAL
The image comparison feature is missing several key images

- every file under "reference_images" should be selectable. don't try to group them, just list them alphabetically by path
- the user should be able to select and of the pngs from the current comic

# Detail
- Currently the list is a dropdown but by including all files, a single dropdown would get unwieldy
- instead implement as a heirarchical menu:

# Menu
    Reference Images
        (use folder structure form disk)
    Comic Images
        (one folder per panel)
