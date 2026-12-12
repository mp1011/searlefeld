---
status: Ready for Review
---

# GOAL
Improve the "Panel Detail" phase of comic generation.

# Detail
1.  Remove the "Current Character" selector. The panel detail no longer focuses on a single character so this UI is not needed. 

2. The generation prompt no longer specifies what percentage of the full comic this panel is. This information is not relevant to generating the panel image. The image size is stated elsewhere and doesn't need to be in this sentence.
    - Example to remove: "The panel is 100% of the page wide and 33% tall; the image is 2400x792 px."

3. Remove this line "No characters other than those listed under **Characters** (and any already in the scene image)." so that the agent is able to draw background characters.

4. Replace the "Keep the scene unchanged" prompt with the following:

## Preserve the background unless change is necessary
Refine the characters in the Background with Characters as a natural part of it, matching its perspective, lighting, colours, linework and rendering style. Change background pixels only where a character or a prop physically affects them: contact and cast shadows that match the scene lighting, and local deformations such as a cushion compressing under their weight. Keep the composition, objects, colours and lighting exactly as they are.