type Coordinate = [number, number];

export function distanceToPracticeRoute(coordinate: Coordinate, route: Coordinate[]) {
  const [longitude, latitude] = coordinate;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return Infinity;
  const scaleX = 111320 * Math.cos(latitude * Math.PI / 180);
  const offset = ([lng, lat]: Coordinate) => [(lng - longitude) * scaleX, (lat - latitude) * 111320];
  let distanceM = Infinity;
  for (let i = 0; i < route.length; i++) {
    const a = route[i], b = route[i + 1] ?? a;
    if (![...a, ...b].every(Number.isFinite)) continue;
    const [ax, ay] = offset(a), [bx, by] = offset(b);
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    distanceM = Math.min(distanceM, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return distanceM;
}

// Camera guidance only. Completion and route progress remain server-authoritative.
export function practiceLocation(position: GeolocationPosition, route: Coordinate[], now = Date.now()) {
  const { latitude, longitude, accuracy } = position.coords;
  const coordinate: Coordinate = [longitude, latitude];
  const valid = Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    && Number.isFinite(accuracy) && accuracy >= 0;
  const fresh = Number.isFinite(position.timestamp) && now - position.timestamp <= 15000 && position.timestamp <= now + 5000;
  const reliable = valid && fresh && accuracy <= 35;
  const distanceM = valid ? distanceToPracticeRoute(coordinate, route) : Infinity;
  return { coordinate, valid, reliable, nearRoute: reliable && distanceM <= 200, distanceM };
}
