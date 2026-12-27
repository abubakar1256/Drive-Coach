# Advanced Route E

The centre catalogue keeps published order (creation time, then ID). The first one to four routes are fixed. Additional public routes after D keep their links, access and trial rules. Generating E never edits the public catalogue.

## Learner flow

1. Complete each fixed route at the centre using Drive Coach GPS. Once parked, save one reflection for the whole drive. The earliest completed and reflected session on each current route version anchors the series. Repeating a drive does not reset this history.
2. With Basic for the selected centre or Premium, open the centre's Route E panel. The final reflection can request generation with consent. Alternatively choose Create Route E while parked.
3. The panel shows the most frequently or recently reported difficulties. Expand My improvement history for the fixed-route counts and the latest 12 E reflections for this account, centre and series. Adjust focus to select your own goals or resume automatic recommendations. Saving a custom selection without goals requests general practice. Changes to the original fixed-route reflections invalidate older overrides.
4. Open a saved E or request a different drive. After an E drive, record difficulties and instructor feedback. Completed drives also offer What went better? Only explicitly reported improvements count. Return to the centre to see how this affects the next drive.

## How selection works

Each fixed drive counts once per skill, including its checklist. An E drive counts once even when the learner and instructor both report the same difficulty. The newest three E drives carry double weight. Instructor support and a difficulty on the most recent drive raise priority. Two completed drives reporting improvement after the most recent difficulty move the skill off the automatic plan. A new difficulty brings it back. Partial drives can flag difficulties. Omissions and GPS completion never count as skill gains.

The server prefers verified, current passage records. If that pool is unavailable, it can use published, reviewed road-validated loops from the same centre when every fixed loop passes the fallback checks. Source-linked loops cannot use that fallback. Start and finish coincide. The selected controls and the full road geometry must pass ordering, duration (23–27 minutes), distance and closure checks.

Generation uses local ranking and Mapbox manoeuvres. It favours passages previously associated with the highest ranked skills. Matching is limited to roundabouts, junctions and merges (the existing lane feature). Other skills remain personal goals. The last six passage sequences are excluded. Routes with at least 58 of 64 corresponding road samples within 60 metres of a fixed drive or one of the last 12 saved E routes are rejected. A different qualifying drive or an exact skill match cannot be guaranteed. A failed request preserves the previous drive.

Existing private routing budgets, five-minute cooldown, eight-request maximum, deletion and 30-day recheck apply. No generation runs on a centre page view. No model receives private notes. Improvement categories are held in the existing reflection JSON. No new Phase 4 migration is required.

## Local verification

Build the API first. Run the targeted Route E tests in api/test/route-e.test.cjs and tests/route-progression.test.cjs. For the database exercise, provide a disposable migrated PostgreSQL database named route_e_test on 127.0.0.1 in ROUTE_E_TEST_URL and run node api/scripts/check-route-e.cjs. The script uses synthetic records and simulated Directions responses. Live routing and real driving require separate verification.
