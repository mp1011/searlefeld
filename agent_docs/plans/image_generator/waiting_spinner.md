---
status: Ready for Review
---

# GOAL
During non-interactive agent sessions, display a loading spinner so the user knows something is happening

# Additional Requirements
- check if we can stream the output of the agent. If so, let the user click the loading spinner to open up a modal that shows the agent output
- On this same modal, provide a "Terminate Session" to force-kill the process
- the existing solution does a full page refresh during its polling. Change this to only update the spinner until the result is ready