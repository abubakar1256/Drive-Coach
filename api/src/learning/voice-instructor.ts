import type { RouteNavigation } from "../routes/navigation-instructions";
import type { Coordinate } from "../routes/route-quality";
import { metres } from "./practice-progress";

// Closed vocabulary only. Never read point descriptions, instructor notes or
// generated text aloud. A routing manoeuvre cannot establish a school zone.
type Kind = "school" | "roundabout" | "merge" | "lane" | "mirrors" | "signs" | "observe";
type Point = { latitude: number; longitude: number; category: string; features: { featureCode: string; verified: boolean }[] };
const categories = new Map<string, Kind>([
  ["school-zone","school"], ["roundabout","roundabout"], ["lane-change","lane"],
  ["mirror-check","mirrors"], ["speed-zone","signs"], ["traffic-light","observe"]
]);

// Reject ambiguous crossings and out-and-back passes instead of announcing
// a point on the wrong approach. Use distance travelled along the saved road.
function offsetFor(point: Point, road: Coordinate[]) {
  let along = 0, best = Infinity, offset = 0, first = Infinity, last = 0;
  for (let i=1; i<road.length; i++) {
    const a=road[i-1], b=road[i], length=metres(a,b);
    if (!length) continue;
    const scale=Math.cos(a[1]*Math.PI/180);
    const x=(b[0]-a[0])*scale, y=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((point.longitude-a[0])*scale*x+(point.latitude-a[1])*y)/(x*x+y*y)));
    const distance=metres([point.longitude,point.latitude],[a[0]+t*(b[0]-a[0]),a[1]+t*y]);
    if (distance<=15) {
      first=Math.min(first,along+t*length);
      last=along+t*length;
      if (distance<best) { best=distance; offset=last; }
    }
    along+=length;
  }
  return best<=15 && last-first<=40 ? offset : undefined;
}

export function instructorPlan(navigation: RouteNavigation, road: Coordinate[], focus: string[] = [],
  points: Point[] = [], reviewedCategories = false) {
  const events: {atM:number; kind:Kind; priority:number}[] = [];
  const wants=(...skills:string[])=>skills.some(skill=>focus.includes(skill));
  function add(atM:number,kind:Kind,priority:number) {
    if (!Number.isFinite(atM) || atM<=0) return;
    events.push({atM,kind,priority});
  }
  for (const point of points) {
    const names = point.features.filter(f=>f.verified).map(f=>f.featureCode);
    if (reviewedCategories) names.push(point.category);
    const kinds = names.map(name=>categories.get(name.trim().toLowerCase().replace(/_/g,"-"))).filter(Boolean);
    if (!kinds.length) continue;
    const at=offsetFor(point,road);
    if (at!==undefined) for (const kind of kinds) if (kind) add(at,kind,kind==="school"?5:3);
  }
  for (const step of navigation.steps) {
    if (["roundabout","roundabout turn","rotary"].includes(step.type)) {
      add(step.alongM,"roundabout",wants("roundabouts")?4:3);
    } else if (step.type==="merge") {
      add(step.alongM,"merge",wants("merging","lanes")?4:3);
    } else if (["turn","end of road","fork","on ramp","off ramp"].includes(step.type)) {
      const kind = wants("signs","priority","speed") ? "signs" :
        wants("junctions","vulnerable") ? "observe" : "mirrors";
      add(step.alongM,kind,wants("observation","junctions","vulnerable","lanes","signs","priority","speed")?2:1);
    }
  }
  return events.sort((a,b)=>a.atM-b.atM || b.priority-a.priority);
}
