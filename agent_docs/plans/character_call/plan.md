---
status: Ready for Review
---

# Panel Overlays

## Goal

Add an optional **Overlays** step between **Panel Detail** and **Speech** in the comic editor. The first use is a strip where Roko makes audio-only phone calls, one per panel. The main scene shows Roko on the phone. A soft-edged portrait shows the reader the other end of the call. The recipient needs no specific background.

## Editor workflow

1. Open **Overlays** for a panel with approved Panel Detail. Show the current saved panel art, **Add overlay**, and a direct **Continue to Speech** action. Panels can also go directly from Panel Detail to Speech.
2. Draw a rectangle on the panel, enter an image prompt, and choose a composite style. The rectangle sets the overlay's size and position. Support **Bordered rectangle** and **Faded bubble** for the initial implementation. Use the existing prompt review and reference inputs so the recipient's portrait can use the comic's character references.
3. Generate the overlay as its own image. Show the proposed composite on the current panel, with the option to compare it with the saved artwork. Let the user redraw the rectangle or switch styles on the generated candidate without another image generation. The user can revise the prompt and regenerate, discard the candidate, or apply it.
4. **Apply overlay** replaces the saved Panel Detail image with the exact composite preview. A panel can have multiple overlays. Each new overlay is previewed and applied over the latest saved image, so later overlays appear on top wherever rectangles overlap. Applied overlays are baked into Panel Detail. Replacing that artwork through Panel Detail replaces the baked composite, too.
5. **Continue to Speech** works with zero or more applied overlays and adds no completion or approval gate. Only applying a candidate changes the saved artwork. Speech uses the latest applied composite.

## Generation and compositing

- Generate only the overlay subject and its requested backdrop. For the call, prompt for a portrait of the recipient holding a phone to their ear, using their turnaround and expression sheet as references. Keep the overlay unlettered. Supply the rectangle's aspect ratio so the result can be fitted without stretching the subject. Preview the final crop before applying it.
- Draw the **Bordered rectangle** style in code. Clip the image to the selected rectangle and draw the border inside it.
- Build the **Faded bubble** style with an alpha mask in code. For a character portrait, use a transparent subject over a soft color halo. Keep the face and phone in the opaque center, and feather the halo and lower edge into the scene. Clip the effect to the selected rectangle so it cannot bleed into a gutter or another panel.
- Convert pointer coordinates to the saved panel's pixel coordinates. Validate that the rectangle has positive area and fits inside the panel. Use the same compositor to prepare the preview and the saved output so the browser zoom cannot affect placement or appearance.

## Pipeline integration

- Add Overlays to the editor navigation as a per-panel view. Keep the persisted Panel Detail and Speech stage numbers and existing approval records. The overlay candidate has a review lifecycle, but Overlays has no stage-level acceptance entry.
- Use the existing image job workflow to stage candidates and keep the saved panel visible during generation, retry, and discard. A preview records the panel artwork and geometry it was built against. If either changes before Apply, require a refreshed preview on the latest panel. Failed saves must leave the previous panel and speech artifacts intact.
- Publish the accepted panel PNG and its matching rectangle in `full_detail.png` through the Panel Detail publication path. Keep the scene record in sync so the overlay does not send the panel back through Detail approval. Update these files and any affected speech state as one recoverable save. `tools/comic/detailStrip.ts` owns the shared strip geometry. `tools/comic/editor/fullDetailPublish.ts` has an existing recoverable publication pattern.
- When applying to a panel that already has Speech, invalidate that panel's lettered render and speech approval. Keep its dialogue and balloon positions, and preserve the other panels' approvals. Use the existing Speech path to render the latest composite and refresh the assembled comic. The overlay adds no extra layer to the Speech or export code paths.

## Authoring the phone-call strip

1. Keep the recipient's dialogue in the panel and use the Panel Detail prompt to direct generation to draw only Roko in the main scene. The author controls who appears through the prompts and placement choices.
2. Draw the cutaway rectangle, prompt for the recipient answering the call, and apply the **Faded bubble** preview.
3. In Speech, use the existing position tools to place the recipient's balloon and aim its tail at the cutaway.

The feature adds no dedicated overlay undo or post-apply editing controls. The [Overlay Only subtask](overlay_character.md) adds a per-character setting for this workflow.

## Testing and verification

- Use an editor route test to open a panel with approved Detail, skip Overlays, and enter Speech without creating overlay state or running image generation. Reopen an existing comic with no overlay data and verify its normal navigation.
- Use a recording image runner to verify that the overlay job gets the prompt, references, and target shape. Changing the style or position of an existing candidate should rebuild the preview without another generation call. Discarding or failing generation should leave the current Detail artwork and Speech state intact.
- Decode fixture PNGs to verify that the bordered style clips to the selected rectangle, that the faded style exposes the base through its edge, and that pixels outside the rectangle are unchanged. Apply two overlays with overlapping bounds and verify the second appears above the first. Verify that the saved panel and corresponding shared strip region match the reviewed composite.
- Try to apply a preview after editing the base panel or changing its layout. Verify that a stale preview cannot overwrite newer work and can be rebuilt. Simulate a publication failure and verify that the panel, strip, and speech state recover together.
- Apply an overlay to a panel with approved Speech. Verify that its lettered render is rebuilt with the new art, its saved balloon positions are reused, and the other panels retain their approval.
- Run `npm run comic:editor:check` and the focused editor Vitest tests. In the editor, verify the sequence with one panel that uses **Faded bubble**, one that applies two overlapping overlays, and one that goes straight to Speech. Check the assembled strip at reading size, including whether Roko's call reads as audio-only and the recipient's speech tail points to the cutaway.
