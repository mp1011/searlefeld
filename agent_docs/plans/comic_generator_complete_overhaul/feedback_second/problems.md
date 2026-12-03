---
status: In Progress
---

# PROBLEM

Several issues exist with panel detail generation.

# Context
Comic: comic_src\002_when_youre_ready
Prompt: comic_src\002_when_youre_ready\logs\037.prompt.md

# Issues
1. The following error message shows "Missing reference images were skipped: Separate placement guide". Likely this is because the reference image shows the placement for the full comic, which was a previous instruction back when we were generating the whole page. Replace this reference with the single panel placement guide

2. The generated image drew both Roko and Max despite the prompt having very clear instructions just to draw Roko. What in the prompt caused the agent to be confused?