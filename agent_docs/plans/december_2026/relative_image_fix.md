---
status: Ready for Review
---

# GOAL 
Support direct image paths relative to repository root when doing image generation.

# Context
I saw the following error when generating a panel detail image:
```
Missing reference images were skipped: comic_src\004_calendar\00_background_and_character_previous.png
```

The given path is relative to the repository root and is not missing.