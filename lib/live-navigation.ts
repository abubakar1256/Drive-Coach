type Coordinate = [number, number];
const instructorPhrases = {
  roundabout: ["Roundabout ahead. Check your mirrors.", "Rotonde in zicht. Controleer je spiegels."],
  merge: ["Merge ahead. Check mirrors and blind spots.", "Invoeging in zicht. Controleer je spiegels en dode hoeken."],
  mirrors: ["Check your mirrors.", "Controleer je spiegels."],
  lane: ["Prepare for the lane change. Check your mirrors.", "Bereid je rijstrookwissel voor. Controleer je spiegels."],
  school: ["School zone ahead. Watch for children.", "Schoolomgeving in zicht. Let op kinderen."],
  signs: ["Check the signs ahead.", "Kijk naar de verkeersborden verderop."],
  observe: ["Look ahead for pedestrians and cyclists.", "Kijk vooruit en let op voetgangers en fietsers."],
} as const;
type InstructorCue = {atM:number; kind:keyof typeof instructorPhrases; priority:number};
export type Guidance = {
  started?: boolean;
  instructor?: InstructorCue[];
  geometry: Coordinate[];
  progressM: number;
  durationSec?: number;
  navigation: { language: "en" | "nl"; steps: Array<{
    type: string; modifier: string; instruction: string; alongM: number; durationSec?: number;
    cues: Array<{ atM: number; text: string }>;
  }> };
};
export type Fix = { coordinate: Coordinate; timestamp: number; accuracy: number; heading: number | null; speed?: number | null };
export type Direction = {
  state: "start" | "off" | "drive" | "finish" | "weak";
  instruction: string;
  distance?: number;
  modifier?: string;
  type?: string;
  speech?: string;
  reminder?: string;
  bearing?: number;
  remainingM?: number;
  remainingSec?: number;
  detour?: Coordinate[];
  rerouting?: boolean;
  toStart?: boolean;
  startError?: boolean;
  noStartRoute?: boolean;
};
const scale = Math.PI / 180 * 6371000;
function vector(a: Coordinate, b: Coordinate) {
  return [(b[0]-a[0]) * scale * Math.cos((a[1]+b[1])*Math.PI/360), (b[1]-a[1])*scale];
}

// The approach can overlap the outgoing road. Wait for the actual meeting
// point before recording or advancing the practice tracker.
export function atPracticeStart(start: Coordinate, fix: Fix, now: number) {
  return fix.accuracy >= 0 && fix.accuracy <= 25 && now-fix.timestamp <= 8000 &&
    now-fix.timestamp >= -2000 && Math.hypot(...vector(start,fix.coordinate)) <= 25;
}

export function matchesRoad(plan: Guidance, road: Coordinate[], locale: string) {
  return plan?.navigation?.language === locale && plan.navigation.steps?.length >= 2 &&
    Number.isFinite(plan.progressM) && plan.geometry?.length === road.length && road.length >= 3 &&
    road.every(([x,y],i) => plan.geometry[i][0] === x && plan.geometry[i][1] === y);
}

// Navigation is local and independent of the API's recorded completion score.
// Only match a plausible window along the road, especially at the shared start/finish.
function createTracker({ geometry, navigation, progressM, durationSec }: Guidance, connector = false, toStart = false) {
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
  // New snapshots carry Mapbox step timings. For older saved drives only
  // the total estimate is available, so use the fraction of road remaining.
  const timed = steps.slice(0,-1).every(step => Number.isFinite(step.durationSec) && step.durationSec! >= 0);
  function remaining(atM: number) {
    const remainingM = Math.max(0, length-atM);
    let remainingSec = durationSec && length ? durationSec * remainingM / length : undefined;
    if (timed) {
      let seconds = 0;
      for (let i=0; i<steps.length-1; i++) {
        const end = steps[i+1].alongM;
        if (end <= atM) continue;
        const fraction = atM <= steps[i].alongM ? 1 : (end-atM)/(end-steps[i].alongM);
        seconds += steps[i].durationSec! * fraction;
      }
      if (seconds > 0 || !remainingM) remainingSec = seconds;
    }
    return { remainingM, remainingSec };
  }
  let along = progressM, lastGood = 0, timestamp = 0;
  let previous: Direction | undefined;
  const spoken = new Set<string>();
  function status(state: Direction["state"], instruction: string): Direction {
    const changed = previous?.state !== state;
    previous = {state,instruction,...(state === "finish" ? {remainingM:0,remainingSec:0} :
      state === "start" ? remaining(along) : {})};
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
      Math.min(previous?.state === "off" ? 100 : 900, Math.max(65,length * 0.2), Math.max(65,(timestamp-lastGood)*0.045));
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
    const tolerance = lastGood || along ? 23 : 25;
    if (best > Math.max(tolerance,fix.accuracy+8) || projection < along-24 || wrongDirection) {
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
    const totals = remaining(along);
    const metresToTurn = Math.max(0,step.alongM-along);
    const direction: Direction = {
      state: "drive", ...totals, distance: Math.round(metresToTurn),
      instruction: step.type === "arrive" && toStart ? (nl ? "Volg de blauwe lijn naar het startpunt" : "Follow the blue line to the start point") :
        step.type === "arrive" && connector ? (nl ? "Volg de blauwe lijn terug naar de route" : "Follow the blue line back to the route") : step.type === "arrive" ? (nl ? "Volg de route naar het eindpunt" : "Follow the route to the finish") : step.instruction,
      modifier: step.modifier, type: step.type, bearing: fix.heading ?? bearing,
    };
    let speech: string | undefined;
    const due = step.cues.filter(c => c.atM <= along + 2).pop();
    const key = index + ":" + (due?.atM ?? "fallback");
    if (due && metresToTurn > 4 && along-due.atM <= 22 && !spoken.has(key)) {
      speech = due.text;
      spoken.add(key);
    } else if (!due && along <= 12 && !spoken.has("depart") && metresToTurn > 65 && !step.cues.some(c => c.atM < 45)) {
      speech = steps[0].instruction;
    } else if (index < steps.length-1 && metresToTurn <= 55 && metresToTurn > 5 &&
        !step.cues.some(c => c.atM > along && c.atM < step.alongM-3) &&
        !step.cues.some(c => c.atM >= step.alongM-75 && spoken.has(index+":"+c.atM)) &&
        !spoken.has(index+":near")) {
      speech = (nl ? "Over " : "In ") + Math.round(metresToTurn) + (nl ? " meter. " : " metres. ") + step.instruction;
      spoken.add(index+":near");
    }
    spoken.add("depart");
    previous = direction;
    return {...direction, speech};
  }
  return { update, weak, remaining, position: () => along, length };
}

export type RejoinPlan = Guidance & { rejoinM: number; destination?: "start" };
export class NoStartRouteError extends Error {}
export type RejoinRequest = (fix: Fix, signal: AbortSignal, destination: "start" | "rejoin") => Promise<RejoinPlan>;

// Coach prompts are opportunistic. Skip a missed window rather than queue
// a late prompt. Directions, signal warnings and return guidance always win.
function createInstructor(plan: Guidance) {
  const events = plan.instructor ?? [];
  const used = new Set<number>();
  const lastKind = new Map<string,number>();
  let lastPrompt = -Infinity, quietUntil = 0, previousTime = 0, previousM = plan.progressM;
  const language = plan.navigation.language === "nl" ? 1 : 0;

  function next(direction:Direction, fix:Fix, along:number, enabled:boolean, now:number) {
    if (direction.speech || direction.state !== "drive" || direction.detour) quietUntil = now+6500;
    if (fix.timestamp<=previousTime || !Number.isFinite(fix.timestamp) || fix.timestamp>now+2000) return;
    const dt=(fix.timestamp-previousTime)/1000, delta=along-previousM;
    previousTime=fix.timestamp;
    previousM=along;
    if (!enabled || !events.length || now<quietUntil || now-lastPrompt<35000 ||
        direction.state!=="drive" || direction.detour || fix.accuracy>20 || now-fix.timestamp>3000 ||
        dt>6 || delta<1 || delta>Math.max(45,dt*40)) return;

    const speed=fix.speed ?? delta/dt;
    if (!Number.isFinite(speed) || speed<2 || speed>45) return;
    const min=Math.max(65,speed*7), max=Math.min(400,Math.max(140,speed*16));
    if ((direction.distance??0)<min) return;
    const step=plan.navigation.steps.find(s=>s.alongM>=along && s.type!=="depart");
    if (step?.cues.some(c=>c.atM>=along-10 && c.atM<=along+Math.max(40,speed*5))) return;
    let selected: InstructorCue | undefined;
    for (const event of events) {
      const ahead=event.atM-along;
      // Do not announce a feature on the far side of an intervening turn.
      if (ahead<min || ahead>max || ahead>(direction.distance??0)+8 || !Number.isFinite(ahead) ||
          !Object.prototype.hasOwnProperty.call(instructorPhrases,event.kind) ||
          used.has(event.atM) || now-(lastKind.get(event.kind)??-Infinity)<90000) continue;
      if (!selected || event.priority>selected.priority) selected=event;
    }
    if (!selected) return;
    for (const event of events) if (Math.abs(event.atM-selected.atM)<50) used.add(event.atM);
    lastKind.set(selected.kind,now);
    lastPrompt=now;
    return instructorPhrases[selected.kind][language];
  }
  return {next, pause:()=>{previousTime=0;}};
}

export function createNavigator(plan: Guidance, request?: RejoinRequest, onRouteReady?: () => void) {
  const instructor = createInstructor(plan);
  const original = createTracker(plan);
  const nl = plan.navigation.language === "nl";
  let connector: { tracker: ReturnType<typeof createTracker>; line: Coordinate[]; offset: number } | undefined;
  let pending: AbortController | undefined;
  let failed = false, offSince = 0, lastSample = 0, observations = 0, retryAfter = 0;
  let started = Boolean(plan.started || plan.progressM > 0);
  let toStart = false, prompted = false, noStartRoute = false;

  function resetAttempt() {
    if (pending && !connector) toStart = false;
    pending?.abort();
    pending = undefined;
    offSince = observations = 0;
    failed = false;
  }
  function pause() {
    instructor.pause();
    resetAttempt();
    return original.weak();
  }
  function startRequest(fix: Fix, now: number, manual = false) {
    if (!request || pending || (!manual && now < retryAfter)) return;
    const controller = new AbortController();
    pending = controller;
    retryAfter = now + 46000;
    failed = false;
    const destination = toStart ? "start" : "rejoin";
    void request(fix,controller.signal,destination).then(result => {
      if (controller.signal.aborted) return;
      if (!Number.isFinite(result.rejoinM) || result.rejoinM < original.position()-100 ||
          result.rejoinM > original.position()+160 || result.rejoinM > original.length ||
          result.navigation.language !== plan.navigation.language || result.geometry.length < 2 ||
          result.navigation.steps.length < 2 || result.progressM !== 0) throw Error("Invalid return route");
      if (toStart && (result.destination !== "start" || result.rejoinM !== 0 ||
          !(Math.hypot(...vector(plan.geometry[0],result.geometry[result.geometry.length-1])) <= 15))) {
        throw Error("Unexpected start point");
      }
      connector = {tracker:createTracker(result,true,toStart),line:result.geometry,offset:result.rejoinM};
      observations = offSince = 0;
    }).catch(error => {
      if (controller.signal.aborted) return;
      failed = true;
      noStartRoute = error instanceof NoStartRouteError;
      if (toStart) { toStart = false; connector = undefined; }
    }).finally(() => {
      if (pending === controller) { pending = undefined; onRouteReady?.(); }
    });
  }

  function navigateToStart(fix: Fix, now = Date.now()) {
    if (started || !request || pending || toStart || !Number.isFinite(fix.accuracy) || fix.accuracy > 25 ||
        fix.accuracy < 0 || !Number.isFinite(fix.timestamp) || !fix.coordinate.every(Number.isFinite) ||
        now-fix.timestamp > 8000 || fix.timestamp > now+2000 || atPracticeStart(plan.geometry[0],fix,now)) return;
    toStart = true;
    startRequest(fix,now,true);
  }

  function observeDeviation(fix: Fix, now: number) {
    if (fix.timestamp <= lastSample) return;
    if (fix.timestamp-lastSample > 8000) observations = 0;
    if (!observations) offSince = fix.timestamp;
    lastSample = fix.timestamp;
    observations++;
    if (observations >= 3 && fix.timestamp-offSince >= 5000) startRequest(fix,now);
  }

  function approach(fix: Fix, now: number): Direction {
    if (!Number.isFinite(fix.timestamp) || now-fix.timestamp > 8000 || fix.timestamp > now+2000 ||
        !Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > 25 || !fix.coordinate.every(Number.isFinite)) return pause();
    if (atPracticeStart(plan.geometry[0],fix,now)) {
      const guided = toStart;
      resetAttempt();
      connector = undefined;
      toStart = false;
      started = true;
      // The last heading belongs to the approach, not the first practice road.
      const first = original.update({...fix, heading:null},now);
      if (guided) first.speech = (nl ? "Startpunt bereikt. De oefenrit begint. " : "Start point reached. Practice begins. ") +
        (first.speech ?? plan.navigation.steps[0].instruction);
      return first;
    }
    if (!toStart) {
      const instruction = nl ? "Ga eerst naar het startpunt." : "Go to the start point first.";
      const speech = prompted ? undefined : instruction;
      prompted = true;
      return {state:"start",instruction,speech,startError:failed,noStartRoute:failed && noStartRoute};
    }
    if (connector) {
      const step = connector.tracker.update(fix,now);
      if (step.state === "drive") {
        resetAttempt();
        return {...step, toStart:true, detour:connector.line};
      }
      if (step.state === "weak") return pause();
      // A snapped destination can sit a few metres from the actual start.
      if (step.state === "finish" && Math.hypot(...vector(fix.coordinate,plan.geometry[0])) <= 45) return {state:"drive",toStart:true,detour:connector.line,
        instruction:nl ? "Ga naar het gemarkeerde startpunt." : "Continue to the marked start point."};
      observeDeviation(fix,now);
      if (!pending) return {state:"off",toStart:true,detour:connector.line,
        instruction:nl ? "Buiten de route naar het startpunt." : "Off the route to the start point."};
    }
    return {state:"start",toStart:true,rerouting:true,
      instruction:nl ? "Route naar het startpunt berekenen…" : "Finding directions to the start…"};
  }

  function navigate(fix: Fix, now: number): Direction {
    if (!started) return approach(fix,now);
    // Match the original line first on every fix. Detours never replace the
    // saved session geometry or artificially advance the completion score.
    const normal = original.update(fix,now);
    if (normal.state !== "off") {
      if (connector && normal.state === "drive" && !normal.speech) {
        normal.speech = nl ? "Je bent weer op de route." : "Back on your practice route.";
      }
      if (normal.state === "drive" || normal.state === "finish") connector = undefined;
      resetAttempt();
      return normal;
    }
    if (connector) {
      const back = connector.tracker.update(fix,now);
      if (back.state === "drive") {
        resetAttempt();
        const rest = original.remaining(connector.offset);
        return { ...back, detour:connector.line,
          remainingM:rest.remainingM+(back.remainingM ?? 0),
          remainingSec:rest.remainingSec === undefined || back.remainingSec === undefined ? undefined :
            rest.remainingSec+back.remainingSec };
      }
      if (back.state === "weak") return pause();
      // A return leg must never issue an arrival or end the practice session.
      if (back.state === "finish") connector = undefined;
    }
    if (!request || fix.accuracy > 25) {
      resetAttempt();
      return normal;
    }
    observeDeviation(fix,now);
    if (pending) return { ...normal, rerouting:true,
      instruction:nl ? "Terugweg berekenen…" : "Finding a way back to your route…" };
    if (failed) return { ...normal, instruction:nl ? "Geen terugweg beschikbaar. Parkeer veilig en controleer de kaart." :
      "No return directions available. Park safely to check the map." };
    return normal;
  }
  function update(fix: Fix, now = Date.now(), coaching = false): Direction {
    const direction = navigate(fix,now);
    const reminder = instructor.next(direction,fix,original.position(),coaching,now);
    return reminder ? {...direction,reminder} : direction;
  }
  return { update, weak:pause, cancel:resetAttempt, navigateToStart, hasInstructor: Boolean(plan.instructor?.length) };
}
