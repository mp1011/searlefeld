---
informational: true
---

<!--
Template notation (for implementers; not part of the rendered prompt):
- {{name}}            value filled programmatically (panels.json, character_references.ts, measurements, job settings).
- {{#name}}...{{/name}}  section rendered only when `name` is present; repeated once per item when `name` is a list.
- [LLM: ...]          the only text the preparation agent may write. Everything else is filled by code.
- Sections marked "Operations:" render only for those operations
  (render = initial character render, tweak = revision of an existing render,
   extract = character cut-out, region = region edit / seam fix, layer = background layer extraction).
Image references are NOT listed in this text. They travel as structured JSON beside the prompt (see "Image inputs" at the end).
-->

Create one image for panel {{panelNumber}} of the comic "{{comicTitle}}". The attached images and the sections below are everything you need. Use your image-generation tool to draw the image; do not paste, composite or retouch pixels with code or an image editor.

{{#excludedCharacters}}
# Scope
Operations: render, tweak (one character of a panel with several).

Draw only {{drawn}}. Do not draw {{excluded}}: they are drawn into this panel by a separate request. If the scene image already shows {{excluded}}, leave them exactly as they are; otherwise leave their place empty. This rule outranks everything below: the Panel description, the User Instruction and any attached panel image may show or mention the whole cast, but use them only for {{drawn}}.
{{/excludedCharacters}}

When instructions conflict, follow this order, highest first:
1. **User Instruction** — the user's request for this image.
2. **Panel** and **Characters** — what this panel of the comic calls for.
3. **General Instructions** — the comic's standing rules.

# Panel
{{panelDescription}}
{{#excludedCharacters}}

This describes the whole finished panel; this image adds only {{drawn}}.
{{/excludedCharacters}}

The panel is {{panelWidth}}% of the page wide and {{panelHeight}}% tall; the image is {{imageWidth}}x{{imageHeight}} px.

# Characters
{{#characters}}
## {{name}}
- **Action:** {{action}}
- **Mood:** {{mood}}
- **Look:** {{look}}
- **Identity:** match the attached reference sheet for {{name}} in face, proportions and colours.
{{/characters}}

{{#otherCharacters}}
## Other characters (scale only)
These characters are in the panel but are not part of this request. Use them only to judge relative size. Do not draw them unless they are already in the scene image; if they are, leave them exactly as they are.
{{#list}}
- {{name}} ({{posture}}): box x={{x}}, y={{y}}, {{width}}x{{height}} px.
{{/list}}
{{/otherCharacters}}

# Composition
Operations: render, tweak.

{{#placement}}
{{name}} is {{posture}}. Their whole figure must fit the box x={{x}}, y={{y}}, {{width}}x{{height}} px, so they are {{height}} px tall in total, with their feet at ({{feetX}}, {{feetY}}). The attached placement guide shows this box as a translucent silhouette (other characters outlined). Use it only for position and size; do not copy the silhouette or outlines into the image.
{{/placement}}

{{#frontLayers}}
## In front of the character
These parts of the scene sit in front of the character and must partly hide them where they overlap. Each is attached as a transparent layer of the same scene:
{{#list}}
- {{label}} (layer {{order}})
{{/list}}
{{/frontLayers}}

## Keep the scene unchanged
Draw the character into the attached scene image as a natural part of it, matching its perspective, lighting, colours, linework and rendering style. Change background pixels only where the character physically affects them: contact and cast shadows that match the scene lighting, and local deformations such as a cushion compressing under their weight. Keep the composition, objects, colours, lighting and any characters already present exactly as they are.

# Revision
Operations: tweak.

The attached previous image is the current version of this panel's {{name}}. Produce a revised version of it: keep everything in it except what the **User Instruction** changes.

# Extraction
Operations: extract, layer.

{{#extract}}
Draw only {{subject}} from the attached source image, unchanged in pose, size, position and colour, on a fully transparent background. Remove everything else. Edges must be clean, with no halo or leftover background colour.
{{/extract}}

# Region
Operations: region (the attached image is the edit target; a white-on-black mask image is attached too).

Change only the area inside the attached mask ({{regionBox}}). Pixels outside it must not change, and the edit must blend seamlessly into its surroundings.

# Seams
Operations: seams.

The attached image has an edited region ({{regionBox}}) pasted in. Blend only the border band (about 24 px each side of the region edge) so lighting, colour, lines and texture flow across it; do not change the picture's content.

# Sketch
Operations: sketch, preview.

Draw a rough "sketch" of {{scopeText}} (the background; the background and characters; or the entire panel with speech bubbles): simple line shapes, no fine detail, texture or shading, with sizes, positions and angles faithful to the description. Followed by the Panel description, the Characters (action, mood, look; speech bubble text only when the scope includes speech, spelled exactly) and no scene-drawing sections. Sketch requests may attach no images.

# Silhouette
Operations: silhouette.

Draw {{subject}} full-body, front view, in a neutral {{pose}} pose, as one flat uniformly dark grey silhouette on plain white (#FFFFFF), filling the image top to bottom. The attached turnaround sheet gives identity and proportions only. Code later thresholds and trims the result.


# General Instructions
{{generalRules}}
<!-- Source: the comic's generation rules plus per-operation standing rules. Rules from agent_docs/03_image_gen.md were triaged in 01_evaluate_image_gen_doc.md; apartment-specific ones (no throw blanket, unfilled collage slots) belong in the per-comic generation rules file. -->
- No speech bubbles, captions or other text.
{{#sceneDetails}}<!-- Operations: render, tweak, region -->
- Keep every detail of the attached scene that remains inside the frame — small fixtures, outlets, trim, wall decorations, furniture, clutter and lighting — unchanged in appearance, size and placement. Do not move off-camera objects into view.
{{/sceneDetails}}
{{#roko}}<!-- only when Roko is under Characters -->
- Roko's two main crown horns sweep backward toward the rear of his skull, away from his forehead, eyes and nose; the tips never curl forward over his face. Keep the smaller lateral horns. "Backward" follows his head through every turn, tilt and slouch, not a fixed page direction.
{{/roko}}
{{#chineseRoom}}<!-- only when Chinese Room is under Characters -->
- Chinese Room is only the wall monitor, with his face drawn as printer dots on it. Do not draw a free-standing body; the human behind the wall stays unseen.
{{/chineseRoom}}
- No characters other than those listed under **Characters** (and any already in the scene image).

# User Instruction
{{#userInstruction}}
{{userInstruction}}

[LLM: restate the request with every reference resolved — for example "match Panel 1" becomes "match the game consoles in the attached Panel 1 image". If a reference cannot be settled, add it to `unresolved` instead of guessing.]
{{/userInstruction}}
{{^userInstruction}}
None. Follow the sections above.
{{/userInstruction}}

# Output
- {{imageWidth}}x{{imageHeight}} px PNG, the same size as the scene image.
- Background: {{background}} <!-- "the full opaque scene" for render/tweak/region; "fully transparent" for extract/layer -->
- One image only. Do not generate variants or a second attempt.

<!--
# Image inputs (structured JSON, sent beside the prompt; not part of the rendered text)

{
  "attach": [                                 // the agent attaches all of these to the image call
    { "path": "...source.png",   "role": "scene",             "note": "edit target" },
    { "path": "...previous.png", "role": "previous image",    "note": "tweak only" },
    { "path": "...max-turnaround-v1.png", "role": "identity reference", "character": "max" },
    { "path": "...guide.png",    "role": "placement guide" },
    { "path": "...table.png",    "role": "front layer", "order": 3, "label": "table" },
    { "path": "...panel-1.png",  "role": "panel reference", "panel": 1, "note": "added when the user instruction refers to Panel 1" }
  ],
  "available": [                              // finished panel images; the agent opens one only if it needs it
    { "path": "...00_....png", "panel": 1 },
    { "path": "...01_....png", "panel": 2 }
  ],
  "unresolved": [],
  "options": {},
  "destination": "...tweak.png"
}

The agent is told: attach every "attach" image; open an "available" image only if the
request needs it, and if it does, move it to "attach" (preparation) or stop and report
(generation), so the reviewed input list stays exact.
-->
