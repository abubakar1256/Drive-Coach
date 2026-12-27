import { createHash } from "node:crypto";
import type { CentreDeparture, OfficialPassagePoint, Route, RoutePoint } from "@prisma/client";
import { currentPassageSource } from "../exam-centres/passage-source-catalog";
import { passageFingerprint } from "../exam-centres/official-passage-catalog";
import { reviewedPassage } from "../routes/official-route-foundation.service";
import { belgianCoordinate, coordinate, passageShapeIssues, type GeoPoint, type RouteAnchor } from "../routes/foundation-quality";
import { publishedRouteOrder, publishedRoutePolicy } from "../routes/published-route-policy";
import { loopClosureIssues, geometryIssues, type Coordinate } from "../routes/route-quality";
import { metres, snapshotDistance } from "./practice-progress";
import { coverageFingerprint, focusCodes, type PrivateSnapshot } from "./personalization-policy";

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const validFocus = (codes: unknown): string[] => Array.isArray(codes) ? focusCodes.filter(code => codes.includes(code)) : [];
export type Passage = GeoPoint & { id:string; sequence:number; junction:string; sourceFingerprint:string; verifiedAt:string|null };
export type Start = GeoPoint & { version:number; reviewedAt:string|null };
export type Choice = { passages:Passage[]; anchors:RouteAnchor[] };
export type ExtraDrive = Omit<PrivateSnapshot,"source"> & {
  source:"PRIVATE_ROUTE_E"; centreSlug:string; series:string; departure:Start; passages:Passage[];
  selection:string; pathHash:string; practiceSource?:string;
};
export function reviewedPool(slug:string, start:CentreDeparture|null, rows:OfficialPassagePoint[]) {
  const source = currentPassageSource(slug);
  if (!source || !start || !belgianCoordinate(start) || !start.reviewedAt || !start.reviewedBy || start.verificationStatus !== "VERIFIED") return null;
  const departure:Start = {latitude:start.latitude, longitude:start.longitude, version:start.version, reviewedAt:start.reviewedAt.toISOString()};
  const points:Passage[] = [];
  for (const p of rows) {
    const entry=source.points.find(s=>s.sequence===p.sequence);
    if (!entry || entry.duplicateOfSequence!==null || p.centreId!==start.centreId || !reviewedPassage(p as Parameters<typeof reviewedPassage>[0])) continue;
    if (p.sourceFingerprint!==passageFingerprint({...entry,sourceUrl:source.sourceUrl,sourceRevision:source.sourceRevision})) continue;
    points.push({id:p.id,sequence:p.sequence,junction:p.junction,latitude:p.latitude!,longitude:p.longitude!,sourceFingerprint:p.sourceFingerprint,verifiedAt:p.verifiedAt!.toISOString()});
  }
  return {departure, points};
}

// Use the same published order for progress, generation and re-opening a saved drive.
export const fixedRoutes = {
  where: publishedRoutePolicy, orderBy: publishedRouteOrder, take: 4,
  include: { points: { orderBy: { sequence: "asc" as const } } },
};
type CentreSources = {
  id: string; slug: string; departure: CentreDeparture|null; officialPassagePoints: OfficialPassagePoint[];
  routes: (Route & {points:RoutePoint[]})[];
};
type Pool = { departure:Start; points:Passage[]; practiceSource?:string };

export function routeEPool(centre:CentreSources):Pool|null {
  const official=reviewedPool(centre.slug,centre.departure,centre.officialPassagePoints);
  if (official && official.points.length>=2) return official;
  // Any catalogue can fall back to its own reviewed road loops. Never substitute
  // unreviewed official coordinates or reuse a stale source-linked route.
  const routes=centre.routes;
  if (!routes.length || routes.some(r=>
    r.centreId!==centre.id || r.status!=="PUBLISHED" || !r.reviewedBy || r.foundation!=null ||
    r.verificationStatus!=="ROAD_VALIDATED" || r.points.length<4 ||
    r.points.some(p=>!belgianCoordinate(p)) || loopClosureIssues(r.points.map(coordinate)).length
  )) return null;
  const first=routes[0].points[0];
  const departure:Start={latitude:first.latitude,longitude:first.longitude,version:routes[0].version,reviewedAt:null};
  const practiceSource=digest([centre.id,...routes.map(coverageFingerprint)]);
  const points:Passage[]=[];
  for(const route of routes) for(const p of route.points.slice(1,-1)){
    if(distance(p,departure)<80 || points.some(q=>distance(p,q)<80)) continue;
    points.push({id:p.id,sequence:points.length+1,latitude:p.latitude,longitude:p.longitude,
      junction:p.title,sourceFingerprint:practiceSource,verifiedAt:null});
  }
  return points.length>=2 ? {departure,points,practiceSource} : null;
}

export function checkedPoolForDrive(centre:CentreSources,drive:ExtraDrive) {
  // Previously saved official drives must still match the official source.
  const pool=drive.practiceSource ? routeEPool(centre) : reviewedPool(centre.slug,centre.departure,centre.officialPassagePoints);
  if (drive.practiceSource && (!pool || !("practiceSource" in pool) || pool.practiceSource!==drive.practiceSource)) return false;
  return !!pool && centre.slug===drive.centreSlug && pool.departure.version===drive.departure.version
    && pool.departure.reviewedAt===drive.departure.reviewedAt && distance(pool.departure,drive.departure)<1
    && drive.passages.every(p=>pool.points.some(q=>p.id===q.id && p.sourceFingerprint===q.sourceFingerprint
      && p.verifiedAt===q.verifiedAt && distance(p,q)<1));
}

const distance = (a:GeoPoint,b:GeoPoint)=>metres(coordinate(a),coordinate(b));
export const selectionKey=(points:Passage[])=>points.map(p=>p.sequence).join("-");
// Compare the road travelled rather than the number of provider vertices.
export function roadSamples(line:Coordinate[]) {
  const length=snapshotDistance(line);
  if(!length) return line;
  const samples:Coordinate[]=[];
  let at=0;
  for(let i=1;i<line.length && samples.length<64;i++) {
    const a=line[i-1],b=line[i],segment=metres(a,b);
    if(!segment) continue;
    while(samples.length<64 && length*samples.length/64<=at+segment) {
      const t=(length*samples.length/64-at)/segment;
      samples.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
    }
    at+=segment;
  }
  return samples;
}

export function pathHash(line:Coordinate[]) {
  if(!snapshotDistance(line)) return digest(line);
  return digest(roadSamples(line).map(point=>point.map(n=>n.toFixed(4)).join(",")));
}

// Compare ordered samples so harmless snapping and resampling do not create a new drive.
export function similarRoad(a:Coordinate[],b:Coordinate[]) {
  if(a.length!==64 || b.length!==64) return false;
  let matches=0;
  for(let i=0;i<a.length;i++) if(metres(a[i],b[i])<=60) matches++;
  return matches>=58;
}

export function featureMatch(code:string,features:string[]) {
  // The existing "lanes" feature denotes a Mapbox merge manoeuvre.
  return features.includes(code==="merging"?"lanes":code);
}

// Learn which passage locations have led to the requested manoeuvres on previous
// drives. Beta(1,1) smoothing keeps unseen locations eligible for exploration.
export function candidates(start:Start, pool:Passage[], templates:RouteAnchor[][], history:ExtraDrive[], focus:string[], random=Math.random) {
  const usable=pool.filter(p=>distance(p,start)>=80);
  const recent=new Set(history.slice(0,6).map(h=>h.selection));
  const supported=focus.filter(c=>["junctions","roundabouts","lanes","merging"].includes(c));
  const affinity=new Map(usable.map(p=>{
    const visits=history.filter(h=>h.passages.some(q=>q.id===p.id));
    const hits=visits.reduce((n,h)=>{
      const rank=supported.findIndex(c=>featureMatch(c,h.observedFeatures));
      return n+(rank<0?0:1/(rank+1));
    },0);
    return [p.id,supported.length?(hits+1)/(visits.length+2):0];
  }));
  const options=new Map<string,Choice & {score:number}>();
  function add(passages:Passage[], anchors:RouteAnchor[]) {
    const key=selectionKey(passages);
    if (anchors.length>5 || recent.has(key) || passageShapeIssues(anchors,start,passages).length) return;
    if (geometryIssues(anchors.map(coordinate)).length) return;
    if (passages.some((p,i)=>passages.slice(0,i).some(q=>distance(p,q)<80))) return;
    const km=snapshotDistance(anchors.map(coordinate))/1000;
    const repeats=passages.filter(p=>history[0]?.passages.some(q=>q.id===p.id)).length;
    const score=random()*2 - repeats*.8 + passages.reduce((n,p)=>n+affinity.get(p.id)!,0)/passages.length*3 - Math.abs(km-12)*.18;
    if ((options.get(key)?.score??-Infinity)<score) options.set(key,{passages,anchors,score});
  }
  // Sample two or three stops, so every selected passage fits a mobile Maps link.
  for(let i=0;i<Math.min(450,usable.length*30);i++){
    const bag=usable.slice(), chosen:Passage[]=[];
    const count=usable.length>=3 && random()<.7?3:2;
    while(bag.length && chosen.length<count) chosen.push(bag.splice(Math.floor(random()*bag.length),1)[0]);
    if(chosen.length!==count) continue;
    const anchors=[start,...chosen,start];
    add(chosen,anchors);
  }
  // Keep the two passages and one useful control in travel order. Reduce the
  // template before Directions so a single mobile link carries every checked stop.
  for(const base of templates) {
    if(base.length<5 || distance(base[0],start)>1 || distance(base[base.length-1],start)>1) continue;
    const nearby=usable.map(p=>{
      let index=1;
      for(let i=2;i<base.length-1;i++) if(distance(p,base[i])<distance(p,base[index])) index=i;
      return {p,index,d:distance(p,base[index])};
    }).filter(v=>v.d<1300).sort((a,b)=>a.index-b.index);
    for(const a of nearby) for(const b of nearby) {
      if(a.index>=b.index || Math.max(a.d,b.d)<100) continue;
      let best=0,detour=0;
      for(let i=1;i<base.length-1;i++) {
        if(i===a.index || i===b.index) continue;
        const control=base[i];
        if(Math.min(distance(control,start),distance(control,a.p),distance(control,b.p))<80) continue;
        const before=i<a.index?start:i<b.index?a.p:b.p;
        const after=i<a.index?a.p:i<b.index?b.p:start;
        const extra=distance(before,control)+distance(control,after)-distance(before,after);
        if(extra>detour) {best=i;detour=extra;}
      }
      if(!best) continue;
      const {latitude,longitude}=base[best];
      const via=[a,b,{index:best,p:{latitude,longitude}}].sort((x,y)=>x.index-y.index);
      add([a.p,b.p],[start,...via.map(v=>v.p),start]);
    }
  }
  const ranked=[...options.values()].sort((a,b)=>b.score-a.score);
  const shaped=ranked.filter(v=>v.anchors.length>v.passages.length+2);
  const plain=ranked.filter(v=>v.anchors.length===v.passages.length+2);
  const picks:Choice[]=[];
  while(picks.length<8 && (shaped.length || plain.length)) {
    const preferred=picks.length%2 ? plain : shaped;
    picks.push((preferred.shift()??shaped.shift()??plain.shift())!);
  }
  return picks;
}

export function matchScore(drive:ExtraDrive,focus:string[]) {
  // Prioritise the highest ranked measurable skill over several weaker matches.
  return focus.reduce((score,code,index)=>score+(featureMatch(code,drive.observedFeatures)?2**(focus.length-index):0),0);
}
