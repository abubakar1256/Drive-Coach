import { metres, type PracticeSnapshot } from "./practice-progress";
import { gpsObservation, type DriveReview } from "./drive-report";

type Reading = { latitude:number; longitude:number; accuracyM:number|null; recordedAt:number };
type Stats = {
  samples:number; usable:number; coverageSec:number; distanceM:number; gaps:number;
  deviationCount:number; deviations:number[]; lastObservedAt?:number; previous?:Reading; anchor?:Reading;
  off?:{since:number; count:number; counted:boolean};
};

// Private sessions need only two rolling fixes, never a permanent breadcrumb trail.
export function recordObservation(snapshot:PracticeSnapshot, saved:unknown, fix:Reading):Stats {
  const stats:Stats = {samples:0,usable:0,coverageSec:0,distanceM:0,gaps:0,deviationCount:0,deviations:[],...(saved as Partial<Stats> || {})};
  const prev=stats.previous;
  const delta=prev ? (fix.recordedAt-prev.recordedAt)/1000 : 0;
  const distance=(a:Reading)=>metres([a.longitude,a.latitude],[fix.longitude,fix.latitude]);
  const observation=gpsObservation(snapshot,{...fix,speedKph:null,recordedAt:new Date(fix.recordedAt)});
  const weak=observation.status==="weak_signal" || observation.status==="unavailable";
  const jump=!weak && prev && delta>0 && delta<=30 && distance(prev)>55*delta;
  const gap=prev && (delta>30 || delta<=0 || jump);
  stats.lastObservedAt=fix.recordedAt;
  stats.samples++;
  if(gap) { stats.gaps++; delete stats.off; delete stats.anchor; }
  if(jump || weak) {
    delete stats.previous; delete stats.anchor; delete stats.off;
    return stats;
  }
  stats.usable++;
  stats.previous=fix;
  if(prev && !gap) stats.coverageSec+=delta;
  if(stats.anchor) {
    const advance=distance(stats.anchor);
    if(advance>Math.max(5,fix.accuracyM??0,stats.anchor.accuracyM??0)) {
      stats.distanceM+=advance;
      stats.anchor=fix;
    }
  } else stats.anchor=fix;
  if(observation.status==="possible_deviation") {
    const off=stats.off={...(stats.off??{since:fix.recordedAt,count:0,counted:false})};
    if(++off.count>=3 && !off.counted && fix.recordedAt-off.since>=5000) {
      off.counted=true;
      stats.deviationCount++;
      if(stats.deviations.length<30) stats.deviations=[...stats.deviations,off.since];
    }
  } else delete stats.off;
  return stats;
}

export function finishStats(saved:unknown) {
  if (!saved) return null;
  const {samples,usable,coverageSec,distanceM,gaps,deviationCount,deviations}=saved as Stats;
  return {samples,usable,coverageSec,distanceM,gaps,deviationCount,deviations};
}

const skills=new Set(["speed","priority","roundabouts","junctions","lanes","observation","signs","vulnerable","merging","space","control","parking","navigation","other"]);
const aliases=new Map([["distance","space"],["manoeuvres","parking"],["mirrors","observation"],["blind_spots","observation"],
  ["signals","signs"],["lane_position","lanes"],["speed_choice","speed"],["following_distance","space"],
  ["vulnerable_users","vulnerable"],["vehicle_control","control"]]);
function categories(input:unknown) {
  return new Set((Array.isArray(input)?input:[]).map((key:string)=>aliases.get(key)??key).filter(key=>skills.has(key)));
}

export function feedbackSummary(value:unknown, review?:DriveReview|null) {
  const data=value as Record<string,unknown>|null;
  const self=categories(data?.difficultyCategories);
  const instructor=categories(data?.instructorFeedback===true?data.instructorCategories:[]);
  const target=review?.source==="instructor_reported"?instructor:self;
  const practice=Object.entries(review?.ratings??{}).filter(([,v])=>v==="practice").map(([key])=>key);
  for (const code of categories(practice)) target.add(code);
  const shared=[...self].filter(code=>instructor.has(code));
  const focus=[...new Set([...shared,...instructor,...self])].filter(c=>c!=="other").slice(0,2);
  return {reflected:!!data, feeling:typeof data?.overallFeeling==="string"?data.overallFeeling:null,
    improved:[...categories(data?.improvedCategories)].filter(c=>!self.has(c)&&!instructor.has(c)),
    self:[...self],instructor:[...instructor],focus,
    instructorNotes:data?.instructorFeedback===true && typeof data.instructorNotes==="string"?data.instructorNotes.slice(0,2000):null,
    checklistNotes:review?.notes??null, checklistSource:review?.source??null};
}

export function privateReport(session:{id:string; startedAt:Date; completedAt:Date; completionPct:number; completionKind:string; reflection:unknown; reportStats:unknown}) {
  const stats=finishStats(session.reportStats);
  const durationSec=Math.max(0,Math.floor((session.completedAt.getTime()-session.startedAt.getTime())/1000));
  return {id:session.id,startedAt:session.startedAt,completed:session.completionKind==="COMPLETED",durationSec,
    completionPct:session.completionPct,
    gps:stats?{usableSamples:stats.usable,distanceM:Math.round(stats.distanceM),gaps:stats.gaps,
      coveragePct:durationSec?Math.min(100,Math.round(100*stats.coverageSec/durationSec)):0,
      coveredSec:Math.floor(stats.coverageSec),deviationCount:stats.deviationCount,
      deviations:stats.deviations.map(t=>new Date(t).toISOString())}:null,
    feedback:feedbackSummary(session.reflection)};
}
