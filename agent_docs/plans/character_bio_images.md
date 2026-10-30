---
status: Done
---

# GOAL

Replace the character bio pictures and text on the website.


# Images
Each image depicts the character in a situation that shows their personality.

Max: she's riding on the back of an industrial cart full of paperclips, in the way that a teenager might ride a on the back of a shopping cart. Paperclips fly off the back, and Max is in her glory.

Roko: He's hunched over a desk with a look of worry, holding a piece of paper titled "Non-helper Torture KPIs" with several graphs. Behind him is a whiteboard with three columns "Helped my Creation | Unsure | Did not Help my Creation" with stick notes in each column representing people. The vast majority are in the "Unsure" column.

Ailan: He's casually sitting on a park bench chatting up some humans. Unbeknownst to him, his shirt has ridden up and his robotic torso is clearly visible

Chinese Room: Dual picture of the face on the monitor, and a picture of a large book entitled "Chinese Room Symbol Transformation Reference, Second Edition"


# Text

Max:
    The enthusiastic Paperclip Maximizer who sees only two things in life: Paperclips, and things that aren't quite paperclips just yet. She loves her friends and looks forward to the day when they meet their full potential as paperclip material.

Roko:
    The neurotic overthinker who's tasked with torturing everyone who didn't contribute to his creation. But did his creators think about the *logistics* of finding all the non-helpers?

Ailan:
    The robot who might pass the Turing Test, but its equally likely everyone is giving him the benefit of the doubt as to not hurt his feelings.

Chinese Room:
    An unseen human, a book of symbols, a symbol printer, and a text to speech engine portrayed as a face on the apartment wall. Obviously, this collection of things has a consciousness. In fact, it's clearly the most level-headed of the ensemble.

## Approved images and implementation

All four images were approved in the review conversation. Final selections:

- Max v2: cart approaches the viewer with Max riding behind it.
- Ailan v2: a subtle glimpse of machinery above his waistband.
- Chinese Room v1: monitor and reference-book diptych.
- Roko v3: report lies on the desk facing him, with title and graphs visible upside down to the audience; no mug or computer. Board notes are all yellow with text marks only, retaining the crowded Unsure column.

The cast cards use lossless WebP exports of these approved images in
`website/public/cast/`, with square framing, explicit dimensions and scene alt
text. Bios follow the requested copy, correcting Ailan’s “its” to “it's” and
preserving emphasis on Roko’s “logistics”. Existing comic appearances remain.
Generation sources and exact prompt records are in
`output/character-bio-images/` (local ignored review artifacts).

Validation: the updated rendered-page test failed against the old portraits,
then all 68 website tests passed with the new images, bios and emphasis.

The main About/cast portrait was also regenerated and approved, using the current
workshop-loft apartment and Chinese Room’s dot-matrix monitor design. The bio
page uses `website/public/cast/cast-portrait-v2.webp`, a lossless export of the
approved `output/character-bio-images/cast-portrait-v2.png`, with explicit
1536 × 1024 dimensions and updated alt text. The city remains unnamed.
