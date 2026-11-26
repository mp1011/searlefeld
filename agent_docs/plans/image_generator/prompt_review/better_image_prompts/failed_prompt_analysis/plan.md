---
status: Done
---

# Goal

Make the image-generation prompt's conflict resolution explicit, so a requested correction can change a previous pose without inadvertently copying an earlier panel's camera angle. The motivating failure is Roko appearing turned instead of sitting with his back aligned with the couch. The captured request is in `prompt.txt`.

# Plan

1. Trace where the preparation request and generation prompt are assembled, including conditional sections for revisions, placement guides, and finished panel references. Preserve the preparation step's existing scope: resolve references and report unresolved ones, rather than rewriting the image prompt or generating images.
2. Organize the generation prompt into numbered priority layers, with a conflict rule immediately before them. Assign every substantive instruction to a layer, including composition and revision, which are missing from the current priority list:
   - Scope constraints, including which characters may be drawn and preservation of existing characters.
   - User instruction and requested revision.
   - Current scene and composition, including placement and scale.
   - Panel and character requirements.
   - Standing comic instructions.
   Make output requirements explicit and resolve their relationship to the layers. Check conditional prompt variants so no section is left outside the hierarchy and no existing essential constraint is lost.
3. Clarify the revision rule: the previous image is the starting point, and its details are retained only where compatible with higher-priority instructions. A requested pose correction may change connected body parts as needed for a natural result, subject to scope and composition constraints.
4. Label attachment roles and limits where they are presented: the scene supplies the current camera and environment perspective; the placement guide supplies position and scale, not appearance; the previous image supplies the starting character; identity references supply design, not pose. When earlier panels are referenced, distinguish continuity from camera angle and body orientation, while respecting an explicit user request to match a particular pose.
5. Review the resulting hierarchy for conflicts between the user instruction, placement box, scene preservation, and output requirements. State precedence explicitly rather than relying on the model to infer it. Keep this general; do not hard-code Roko's correction or rewrite the user's instruction.
6. Update appropriate prompt tests to cover layer ordering, attachment roles, and revision precedence across applicable variants. Check that reference resolution and unresolved-reference behavior still work. Inspect a representative assembled prompt using the captured scenario; no image generation is required for this plan's verification.

# Acceptance criteria

- Every applicable prompt section has an unambiguous place in the conflict hierarchy, including revision and composition.
- The previous image cannot implicitly override a requested correction; the current scene determines perspective unless a higher-priority instruction explicitly says otherwise.
- Attachment purposes and limits are clear, and existing scope, scene preservation, and output constraints remain intact.
- Tests cover representative conditional variants and pass, and the assembled prompt is reviewed for readability.
