# Voice instructor for live practice

## Driver controls

While parked, enable **Voice instructor** in the GPS dialog or the private route GPS setup. Coaching starts off on each page load. During live guidance, **Coach** controls extra reminders and **Voice** controls all speech. The coach switch only appears when the checked route has eligible cues. Keep Drive Coach visible for GPS and speech. Google Maps and Waze run their own navigation.

The instructor follows the existing paid centre entitlement, including Basic for the chosen centre, Premium, and authorised administrators. The trial retains its existing navigation. This change requires no schema migration, new credentials or additional Directions requests.

## How cues are selected

- The server builds cues after checking session ownership, entitlement and matching road geometry. For fixed routes it uses the most recently updated reflection from a completed drive at that centre. For Route E and hometown practice it uses the saved focus codes.
- A mapped roundabout, rotary or merge can trigger an approach reminder. Turns and forks can trigger a mirror, observation or signs prompt. The system does not infer speed limits, violations or right of way.
- For a school zone, use the exact point category `school-zone` on a human-reviewed, verified and published route, or a verified `SCHOOL_ZONE` point feature. Supported categories also include `roundabout`, `lane-change`, `mirror-check`, `speed-zone` and `traffic-light`. Recheck feature evidence after moving or reclassifying a point. Automatic road validation alone does not verify a category.
- Point reminders require the same saved route fingerprint and a unique match within 15 m of the road. Private routes use their own manoeuvres. They do not inherit school zones from nearby centres.
- The browser selects short English or Dutch phrases from a fixed list. No location, notes or spoken text go to a generative AI service. The feature does not observe whether a learner actually checked mirrors.

## Timing and release checks

The coach uses the existing GPS stream. It skips reminders during return guidance, poor signal, stationary samples, stale readings and busy speech. The minimum gap is 35 seconds across tips and 90 seconds for the same kind. Upcoming turn announcements take priority. Missed tips are discarded.

Before a live rollout, check speech on a real device with the screen on, including muted voice, coach-only mute, audio interruptions and language switching. Use a passenger or instructor for observations. The local simulation uses mock speech and GPS.
