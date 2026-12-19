# Route E after four fixed drives

The centre catalogue uses its existing published order (creation time, then ID). A–D are the first four published routes. Changing E never writes to the public catalogue or changes the original drives. Published entries after D are labelled Extra 1, Extra 2 and so on. They retain their links, trial eligibility and access rules. An administrator changing the published set or a route version can change which completions count.

## Learner flow

1. Complete A–D at one centre, in any order. Each route needs one GPS-completed drive with an answer for every numbered point on the current version. A fully reviewed repeat also qualifies. Ending early or opening external directions alone cannot certify completion.
2. Once safely parked, pause tracking or end the drive. Review visited points in order. Submit saves one answer against that session, then advances to the next visited point. Reopen a completed report from the centre to resume. The first fully reviewed completion per route supplies the suggested focus, weighted by repeated difficulties. Learners can edit their overall focus later.
   The last submission can also request Route E when eligible. If routing is paused, the learner can still save all answers. Old reports and previously saved Route E drives remain available under existing access and expiry rules.
3. While parked, create Route E. The server checks Basic for this centre or Premium, the current series, and the reviewed start and passage records. Centres without enough reviewed content cannot generate a drive. Existing admin access remains unchanged.
4. Open the private drive, repeat it, or choose Change Route E at the centre. Newer E feedback contributes to the next selection until the learner edits the review again. A failed request leaves existing drives intact.

## Selection and limits

The server samples two or three verified passages, including candidates that retain road-shaping controls. It excludes recent passage sequences, compares resampled road geometry with A–D and recent E drives, and ranks candidates using previous manoeuvre matches with smoothed frequencies. This is a local adaptive algorithm. No chat model receives learner records. Only Mapbox-reported manoeuvres contribute to roundabout, junction and lane-related matches. Other reported skills remain personal practice goals.

Mapbox must confirm an ordered, connected return drive of 1,380–1,620 seconds. A qualifying route or skill match is not guaranteed. Google Maps can recalculate connecting roads. Private drives share the existing hometown GPS, history, access expiry, delete controls and 30-day recheck policy. Route E shares the configured daily/monthly private routing limits, five-minute cooldown and eight-request reservation. There is no new subscription, migration or automatic provider call on page load.

The centre page shows a countdown for the personal cooldown or a local reset time for a shared limit. Learners can still open their last saved Route E during the wait.

## Local verification

Build the API first. Run `node --test api/test/route-e.test.cjs api/test/personalized-practice.test.cjs tests/route-progression.test.cjs`. For the database exercise, provide a migrated, disposable PostgreSQL database named `route_e_test` on 127.0.0.1 in `ROUTE_E_TEST_URL` and run `node api/scripts/check-route-e.cjs`. It creates synthetic users, plans, completion records and centre data, uses simulated Directions responses and exercises the real database reservation counters. Use a dedicated test database. Live Directions and an actual drive require separate verification.
