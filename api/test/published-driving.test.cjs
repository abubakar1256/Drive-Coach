require("reflect-metadata");
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { DrivingRouteService } = require("../dist/src/routes/driving-route.service");
const { RoutesService } = require("../dist/src/routes/routes.service");
const { LearningService } = require("../dist/src/learning/learning.service");
const { publishedDrivingResult } = require("../dist/src/routes/published-driving-result");
const { coverageFingerprint } = require("../dist/src/learning/personalization-policy");

const geometry = [[5, 50], [5.01, 50], [5.01, 50.01], [5, 50.01], [5, 50]];
const points = geometry.map(([longitude, latitude], i) => ({ id: "point-" + i, sequence: i + 1, longitude, latitude }));
const route = {
  id: "route-a", centreId: "centre-a", version: 2, points, status: "PUBLISHED",
  durationMin: 25, reviewedBy: "ROAD_ROUTING_ENGINE", verifiedAt: new Date("2026-10-18"),
  verificationStatus: "ROAD_VALIDATED",
};
const timeChanged = {
  valid: false, issues: ["UNDER_23_MINUTES"], durationSec: 1318.291,
  distanceM: 18142.062, coordinates: geometry,
};
const originalFetch = global.fetch;
const originalToken = process.env.MAPBOX_DIRECTIONS_TOKEN;
afterEach(() => {
  global.fetch = originalFetch;
  if (originalToken === undefined) delete process.env.MAPBOX_DIRECTIONS_TOKEN;
  else process.env.MAPBOX_DIRECTIONS_TOKEN = originalToken;
});
function routingResponse(durationSec = timeChanged.durationSec, modifier) {
  process.env.MAPBOX_DIRECTIONS_TOKEN = "test-only";
  global.fetch = async () => ({
    ok: true, json: async () => ({ code: "Ok", routes: [{
      duration: durationSec, distance: timeChanged.distanceM, geometry: { coordinates: geometry },
      legs: [{ steps: [{ maneuver: { modifier } }] }],
    }] }),
  });
}

test("changed duration remains visible as a warning on an already reviewed published route", () => {
  for (const issue of ["UNDER_23_MINUTES", "OVER_27_MINUTES"]) {
    const result = publishedDrivingResult({ ...timeChanged, issues: [issue], durationSec: issue.startsWith("UNDER") ? 1318.291 : 1800 }, route);
    assert.equal(result.valid, true);
    assert.deepEqual(result.durationWarnings, [issue]);
    assert.deepEqual(result.issues, []);
    assert.equal(result.coordinates, geometry);
    assert.equal(timeChanged.valid, false);
  }
});

test("draft, unreviewed, and previously out-of-target routes cannot use the published duration allowance", () => {
  for (const patch of [
    { status: "DRAFT" }, { reviewedBy: null }, { reviewedBy: " " }, { verifiedAt: null },
    { verificationStatus: "UNVERIFIED" }, { durationMin: 22 }, { durationMin: 28 }, { durationMin: null },
  ]) assert.equal(publishedDrivingResult(timeChanged, { ...route, ...patch }), timeChanged);
});

test("road errors and provider failures remain blocking for published routes", () => {
  for (const issue of ["SELF_CROSSING", "BACKTRACKING", "REVISITED_ROAD", "U_TURN", "OPEN_ROUTE", "ROUTING_UNAVAILABLE", "ROUTING_NOT_CONFIGURED", "INVALID_ROUTING_RESPONSE", "NO_DRIVABLE_ROUTE"]) {
    const result = { ...timeChanged, issues: [issue, "UNDER_23_MINUTES"] };
    assert.equal(publishedDrivingResult(result, route), result);
  }
});

test("admin publication stays strict while published practice uses the new estimate", async () => {
  routingResponse();
  const driving = new DrivingRouteService();
  await assert.rejects(driving.requireValid(points), /UNDER_23_MINUTES/);
  const checked = await driving.requireValid(points, route);
  assert.equal(checked.valid, true);
  assert.equal(checked.durationSec, 1318.291);
  assert.equal((await driving.evaluate(points)).valid, false);
  routingResponse(1500, "uturn");
  await assert.rejects(new DrivingRouteService().requireValid(points, route), /U_TURN/);
});

test("public and signed-in routes agree on navigation readiness and preserve redaction and access checks", async () => {
  let checks = 0;
  const service = new RoutesService(
    { route: { findFirst: async () => route } },
    { evaluate: async () => timeChanged },
    { requireAccess: async () => { checks++; return { premium: true }; } },
  );
  const publicRoute = await service.getBySlug("route-a");
  assert.equal(publicRoute.driving.valid, true);
  assert.equal(publicRoute.durationMin, 22);
  assert.deepEqual(publicRoute.driving.durationWarnings, ["UNDER_23_MINUTES"]);
  assert.deepEqual(publicRoute.driving.coordinates, []);
  assert.deepEqual(publicRoute.points, []);
  const accessible = await service.getAccessibleBySlug("learner", "route-a");
  assert.equal(checks, 1);
  assert.equal(accessible.driving.valid, true);
  assert.equal(accessible.driving.durationSec, 1318.291);
  assert.equal(accessible.points, points);
  const denied = new RoutesService({ route: { findFirst: async () => route } },
    { evaluate: () => { throw Error("Must not route before access"); } },
    { requireAccess: async () => { throw Error("Access required"); } });
  await assert.rejects(denied.getAccessibleBySlug("learner", "route-a"), /Access required/);
});

test("practice starts, reuses its active session, and repeats the saved route when only its estimate changes", async () => {
  routingResponse();
  let active = null;
  let archived = null;
  let created = 0;
  const transaction = {
    $executeRawUnsafe: async () => 1,
    auditLog: { create: async () => ({}) },
    practiceSession: {
      findFirst: async () => active,
      create: async ({data}) => { active = { id: "session-" + (++created), ...data }; return active; },
    },
  };
  const prisma = {
    routePoint: { findMany: async () => points },
    practiceSession: { findFirst: async () => archived },
    $transaction: async callback => callback(transaction),
    $executeRawUnsafe: async () => 1,
  };
  const service = new LearningService(prisma, new DrivingRouteService(), {
    requireAccess: async () => ({ route, premium: true }),
  });
  const started = await service.startSession("learner", { routeId: route.id });
  assert.equal(started.routeSnapshot.durationSec, 1318.291);
  assert.deepEqual(started.routeSnapshot.geometry, geometry);
  assert.equal(started.routeSnapshot.routeFingerprint, coverageFingerprint(route));
  const retried = await service.startSession("learner", { routeId: route.id });
  assert.equal(retried.id, started.id);
  assert.equal(created, 1);

  archived = { ...started, completedAt: new Date() };
  active = null;
  const repeated = await service.repeatSession("learner", started.id, route.id);
  assert.deepEqual(repeated.routeSnapshot, started.routeSnapshot);
  assert.equal(created, 2);

  active = null;
  archived.routeSnapshot = { ...archived.routeSnapshot, routeVersion: 1 };
  await assert.rejects(service.repeatSession("learner", started.id, route.id), /fresh check/);
});

