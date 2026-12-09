---
status: Ready for Review
---

# GOAL
The Character Size and Pose Editor pages need to support secondary characters.

# Detail
- Discover secondary characters from `panels[].characters[].character` across all comics. Micah is the structured name in *Agony Per BTU*. Harold in the descriptions is a mistake.
- Let the user enter secondary heights on Character Sizes. Prefill both pose heights from Ailan.
- Reuse Ailan's standing and sitting silhouettes for secondary characters in Pose Editor. Generate pose artwork with the secondary character's own reference.

## Research

Character sizes are stored in the reference library. Chinese Room is a main cast member depicted as a monitor. The Pose Editor uses a measurement silhouette for placement and a separate turnaround for identity during generation.

## Implementation Plan

Discover names in comic panel records, normalize aliases by slug, and expose a height form for each secondary character. Save heights to the existing size config. Use Ailan's silhouettes with the saved heights when placing a secondary character, and use the secondary character's own turnaround for artwork.

## Testing Plan

Exercise discovery, default and saved heights, pose placement and reopening, reference selection during generation, and validation through the editor routes.
