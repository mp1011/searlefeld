---
status: Done
subtask_of: plans/image_generator/image_generator_phase_3/character_editor/plan.md
---

# GOAL
Improve the "Full Render" phase of character generation

# Desired Behavior
Currently, we show the character positioned as the user resized them. Rather than using this directly, we want to use this as a basis for the real image.

The agent is instructed to keep the character in the same position and to leave the background as is, but it should add shadows and any environmental deformations.

## Implementation
- Supply the background with approved characters and the saved resized transparent placeholder separately. Use the placeholder as inspiration for placement, scale and pose; redraw the character with matching perspective, lighting, colours, linework and natural contact points. Explicitly prohibit pasting or copying placeholder pixels into the scene.
- Preserve placement, size and pose in the prompt; request contact/cast shadows and environmental deformations while retaining the surrounding scene.
- Publish the complete validated image so effects outside the character rectangle survive; retain cumulative approved scenes for subsequent characters.

## Verification
- Regression test observed generated pixels outside the rectangle being discarded before the change, then retained afterward.
- Fake-agent route test checks input scene pixels, integration instructions, dimension rejection without overwriting the prior result, and approval.
- Follow-up regression confirmed the input scene had pasted placeholder pixels before the correction; it now retains background pixels at that location and supplies the positioned character reference separately.
- Character suites (31 tests) and editor TypeScript check pass. No heavy suite is configured. Real-model visual quality was not exercised.
- Broader comic suite: 309/311 passed; Codex subprocess test cannot find `node` on PATH, and scaffold subprocess fails in `os.userInfo` (`uv_os_get_passwd` / ENOMEM). Mechanical checks pass through source assertions and skill integrity, then stop at the npm audit gate in this environment.
