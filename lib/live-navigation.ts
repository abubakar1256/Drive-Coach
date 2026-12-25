type Coordinate = [number, number];
export type Guidance = {
  geometry: Coordinate[];
  progressM: number;
  navigation: { language: "en" | "nl"; steps: Array<{
    type: string; modifier: string; instruction: string; alongM: number;
    cues: Array<{ atM: number; text: string }>;
  }> };
};
export type Fix = { coordinate: Coordinate; timestamp: number; accuracy: number; heading: number | null };
export type Direction = {
  state: "start" | "off" | "drive" | "finish" | "weak";
  instruction: string;
  distance?: number;
  modifier?: string;
  type?: string;
  speech?: string;
  bearing?: number;
};
const scale = Math.PI / 180 * 6371000;
function vector(a: Coordinate, b: Coordinate) {
  return [(b[0]-a[0]) * scale * Math.cos((a[1]+b[1])*Math.PI/360), (b[1]-a[1])*scale];
}

export function matchesRoad(plan: Guidance, road: Coordinate[], locale: string) {
  return plan?.navigation?.language === locale && plan.navigation.steps?.length >= 2 &&
    Number.isFinite(plan.progressM) && plan.geometry?.length === road.length && road.length >= 3 &&
    road.every(([x,y],i) => plan.geometry[i][0] === x && plan.geometry[i][1] === y);
}

// Navigation is local and independent of the API's recorded completion score.
// Only match a plausible window along the road, especially at the shared start/finish.
export function createNavigator({ geometry, navigation, progressM }: Guidance) {
  const nl = navigation.language === "nl";
  const steps = navigation.steps;
  const segments: Array<{ a: Coordinate; dx: number; dy: number; size: number; start: number; angle: number }> = [];
  let length = 0;
  for (let i=1; i<geometry.length; i++) {
    const a = geometry[i-1];
    const [dx,dy] = vector(a,geometry[i]);
    const size = Math.hypot(dx,dy);
    if (size > 0) segments.push({ a, dx, dy, size, start: length, angle: Math.atan2(dx,dy)*180/Math.PI });
    length += size;
  }
  let along = progressM, lastGood = 0, timestamp = 0;
  let previous: Direction | undefined;
  const spoken = new Set<string>();
  function status(state: Direction["state"], instruction: string): Direction {
    const changed = previous?.state !== state;
    previous = {state,instruction};
    return {...previous, speech: changed ? instruction : undefined};
  }
  function weak() {
    if (previous?.state === "finish") return previous;
    return status("weak", nl ? "Zwak GPS-signaal. Begeleiding gepauzeerd." : "Weak GPS signal. Guidance paused.");
  }
  function update(fix: Fix, now = Date.now()): Direction {
    if (previous?.state === "finish") return previous;
    if (!Number.isFinite(fix.timestamp) || now-fix.timestamp > 8000 || fix.timestamp > now+2000 ||
        !Number.isFinite(fix.accuracy) || fix.accuracy > 35 || fix.accuracy < 0 || !fix.coordinate.every(Number.isFinite) ||
        Math.abs(fix.coordinate[0]) > 180 || Math.abs(fix.coordinate[1]) > 90) return weak();
    if (fix.timestamp <= timestamp && previous) return previous;
    timestamp = fix.timestamp;
    const maxAdvance = !lastGood ? (along ? 180 : 110) :
      Math.min(900, length * 0.2, Math.max(65,(timestamp-lastGood)*0.045));
    let best = Infinity, projection = along, bearing = 0;
    for (const s of segments) {
      if (s.start > along + maxAdvance) break;
      if (s.start + s.size < along-35) continue;
      const [x,y] = vector(s.a,fix.coordinate);
      const t = Math.min(1,Math.max(0,(s.dx*x+s.dy*y)/(s.size*s.size)));
      const distance = Math.hypot(x-s.dx*t,y-s.dy*t);
      const at = s.start + t*s.size;
      if (at < along-35 || at > along+maxAdvance || distance >= best) continue;
      best = distance;
      projection = at;
      bearing = s.angle;
    }
    const wrongDirection = fix.heading !== null && Math.cos((fix.heading-bearing)*Math.PI/180) < -0.7;
    if (best > Math.max(23,fix.accuracy+8) || projection < along-24 || wrongDirection) {
      if (!lastGood && !along) return status("start", nl ? "Ga eerst naar het startpunt." : "Go to the start point first.");
      return status("off", nl ? "Buiten de route. Hervat de route zodra het veilig kan." : "Off route. Rejoin the marked route when safe.");
    }
    lastGood = timestamp;
    along = Math.max(along,projection);
    if (length > 0 && along >= length*0.98 && length-projection <= 22 &&
        Math.hypot(...vector(fix.coordinate,geometry[geometry.length-1])) <= 25) {
      return status("finish", nl ? "Eindpunt bereikt. Parkeer veilig en beëindig de rit." : "Finish reached. Park safely before ending practice.");
    }
    // Use the departure cue once. At a turn, allow a few metres of GPS drift
    // before moving to the next instruction. Never speak a stale cue after a gap.
    let index = steps.findIndex((s,i) => i > 0 && s.alongM + 4 >= along);
    if (index < 0) index = steps.length-1;
    const step = steps[index];
    const remaining = Math.max(0,step.alongM-along);
    const direction: Direction = {
      state: "drive", distance: Math.round(remaining),
      instruction: step.type === "arrive" ? (nl ? "Volg de route naar het eindpunt" : "Follow the route to the finish") : step.instruction,
      modifier: step.modifier, type: step.type, bearing: fix.heading ?? bearing,
    };
    let speech: string | undefined;
    const due = step.cues.filter(c => c.atM <= along + 2).pop();
    const key = index + ":" + (due?.atM ?? "fallback");
    if (due && remaining > 4 && along-due.atM <= 22 && !spoken.has(key)) {
      speech = due.text;
      spoken.add(key);
    } else if (!due && along <= 12 && !spoken.has("depart") && remaining > 65 && !step.cues.some(c => c.atM < 45)) {
      speech = steps[0].instruction;
    } else if (index < steps.length-1 && remaining <= 55 && remaining > 5 &&
        !step.cues.some(c => c.atM > along && c.atM < step.alongM-3) &&
        !step.cues.some(c => c.atM >= step.alongM-75 && spoken.has(index+":"+c.atM)) &&
        !spoken.has(index+":near")) {
      speech = (nl ? "Over " : "In ") + Math.round(remaining) + (nl ? " meter. " : " metres. ") + step.instruction;
      spoken.add(index+":near");
    }
    spoken.add("depart");
    previous = direction;
    return {...direction, speech};
  }
  return { update, weak };
}
