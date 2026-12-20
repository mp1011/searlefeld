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
6. Once approved, these become new background images which copy the poses and measurement information from their source image.