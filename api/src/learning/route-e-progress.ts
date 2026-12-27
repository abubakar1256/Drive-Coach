import { validFocus } from "./route-e-policy";

type FixedDrive = {skills:string[]; instructor:string[]};
type FollowUp = { startedAt:Date; completionKind:string; reflection:unknown };

// One vote per drive. A missing skill is unassessed, never evidence of progress.
export function routeEProgress(fixed:FixedDrive[], recent:FollowUp[]) {
  const history=recent.slice(0,12).map(session=>{
    const data=session.reflection as Record<string,unknown>|null;
    const instructor=data?.instructorFeedback===true ? validFocus(data.instructorCategories) : [];
    const needs=validFocus([...validFocus(data?.difficultyCategories),...instructor]);
    const completed=session.completionKind==="COMPLETED";
    const better=completed ? validFocus(data?.improvedCategories).filter(code=>!needs.includes(code)) : [];
    return {date:session.startedAt.toISOString(),completed,needs,better,instructor};
  });
  const codes=validFocus([...fixed.flatMap(d=>d.skills),...history.flatMap(d=>d.needs)]);
  const skills=codes.map(code=>{
    const baseline=fixed.filter(d=>d.skills.includes(code)).length;
    const repeated=history.filter(d=>d.needs.includes(code)).length;
    const supported=[...fixed,...history].filter(d=>d.instructor.includes(code)).length;
    const lastIssue=history.findIndex(d=>d.needs.includes(code));
    const after=history.slice(0,lastIssue<0?history.length:lastIssue);
    const better=after.filter(d=>d.better.includes(code)).length;
    // Two explicit positive drives after the last difficulty move it off the plan.
    const improved=better>=2;
    const weight=baseline + history.reduce((sum,d,i)=>sum+(d.needs.includes(code)?(i<3?2:1):0),0)
      + Math.min(2,supported)*0.5 + (lastIssue===0?1:0) - better*0.5;
    return {code,baseline,repeated,supported,better,improved,weight};
  }).sort((a,b)=>Number(a.improved)-Number(b.improved)||b.weight-a.weight);
  return {
    suggested:skills.filter(s=>!s.improved).map(s=>s.code),
    skills:skills.map(({weight,...row})=>row),
    history:history.map(({instructor,...row})=>row),
  };
}
