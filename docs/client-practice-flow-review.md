# Client practice-flow review — 18 December 2026

The supplied 45-second video shows a practice recording starting after GPS consent (0–14 seconds), no clear next navigation step (14–33 seconds), and confusion about ending the session without having driven (34–45 seconds). The visual review and local speech transcription were used together; uncertain mixed-language words are not treated as additional requirements.

## Changes

- Place the selected route's Google Maps/Waze actions beside the practice controls, both before and after a recording starts. Explain that recording and route guidance are separate, and how to handle Google Maps Preview.
- Explain the distinction in the GPS consent dialog. Location access stays opt-in.
- Rename the end-session action to **End practice / Oefenrit stoppen**. A partial session remains ENDED, with its measured percentage and reflection. Only the existing server-confirmed COMPLETED result marks a route complete.
- Restore the authenticated user's active session for the current route after returning from navigation. Do not restore other routes or ended sessions, request location automatically, or let a late restore overwrite a newly started session.
- Only restore sessions that the API marks recording-eligible. Legacy sessions without a route snapshot keep the standard Start flow, which obtains a usable reviewed snapshot. History exposes a boolean, not saved route geometry.
- Keep the full driving geometry in view by default. Camera following is explicit and only works near the driving geometry. Manual dragging exits follow mode. **Show full route** restores the route bounds.
- Do not move the camera or append a displayed track from weak, stale or invalid GPS. Explain weak GPS and being away from the route. Existing consented server observations and server-side progress validation remain in place.
- Apply the shared components across centres/routes, with English and Dutch copy.

## Verification

- Frontend tests cover camera behaviour, GPS quality, session restoration, late responses, consent, access, route links and completion state.
- Production Next.js build, including type checking.
- Local browser fixture: remote synthetic location leaves the route visible; recording without GPS shows the next navigation action; ending at 0% states that the full route was not followed.
- Phone-sized viewport checked at 390×844 without horizontal overflow.
- Temporary preview pages and fake API were removed after verification. No production practice session or real GPS trace was created.

Google Maps still calculates its own roads between exported anchors; Waze opens the route start only. Browser background GPS is not guaranteed. Physical Android/iPhone driving and background tracking were not field-tested.
