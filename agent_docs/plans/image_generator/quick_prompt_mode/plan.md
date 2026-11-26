---
status: Ready for Review
---

# GOAL
We haven't fully decided if the advanced prompt generation is always ideal, so we'll introduce a second, much simpler prompting system

# UI
- On the image generation page, rename "Generate" to "Generate (advanced)". This will go on to the existing image generation
- next to it, add another button "Generate (basic)"

# Behavior
Simple generate mode goes immediately to image creation, without the prompt review step.

Basic skips reference checks and lookup. The user supplies any additional
reference image paths in the prompt.

The image prompt is much simpler:

# Prompt 
- if "Use Existing Image as Context" is checked
Modify the image [path to existing images] with the following changed: [user prompt]. If you need to reposition a character, refer to [path to panel background image] to see what was behind the character. The new image should be [width] x [height]. 

- if "Use Existing Image as Context" is unchecked
Create a [width] x [height] image, based on [path to panel background image], with the following additions: [user prompt]

# After Generation
The user is presented with the same options (such as accept, resize to fit, discard)

## Research

The stage 5 prompt form is shared by the whole panel and individual characters. Individual renders already have a held-image review with accept, resize and discard. The existing whole-panel advanced flow saves the generated scene immediately.

## Context

- `tools/comic/editor/characterPromptPanel.ts` and `actions.ts` render and dispatch the shared form.
- `tools/comic/editor/jobs.ts`, `characterPromptReview.ts` and `characterGenerated.ts` handle generation, PNG handoff and held results.

## Implementation Plan

Keep the current advanced route and add a direct basic request using the selected panel's dimensions and background. With context checked, use the currently displayed image for the selected scope. Show the held result and reuse the accept, resize and discard controls for both scopes.

## Testing Plan

Submit the form through the editor router with a fake image agent and real PNG fixtures. Observe the exact image prompt and input paths, the number of agent calls, the image-only review after reloading, and the files left by each settlement action.
