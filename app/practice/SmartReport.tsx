"use client";

import {useEffect,useState} from "react";
import {authFetch} from "../../lib/clientSession";
import {useCurrentLocale} from "../../lib/useLocale";
import "./smart-report.css";

const API=process.env.NEXT_PUBLIC_API_URL??"/api/v1";
const skills = {
  speed:["Speed","Snelheid","Review a speed change with your instructor.","Bespreek een snelheidsverandering met je begeleider."],
  priority:["Priority","Voorrang","Discuss who had priority at one junction.","Bespreek wie voorrang had op een kruispunt."],
  roundabouts:["Roundabouts","Rotondes","Review lane choice and exit preparation at a roundabout.","Bespreek de rijstrookkeuze en het verlaten van een rotonde."],
  lanes:["Lane changes","Rijstrookwissels","Practise planning a lane change with your instructor.","Oefen het plannen van een rijstrookwissel met je begeleider."],
  observation:["Observation","Kijkgedrag","Review a mirror or blind spot check together.","Bespreek samen een spiegel- of dodehoekcontrole."],
  signs:["Signs and signals","Borden en signalen","Review which signs or signals you found confusing.","Bespreek welke borden of signalen je verwarrend vond."],
  junctions:["Junctions","Kruispunten","Discuss your approach to one difficult junction.","Bespreek hoe je een moeilijk kruispunt naderde."],
  vulnerable:["Pedestrians and cyclists","Voetgangers en fietsers","Discuss where cyclists or pedestrians were hard to see.","Bespreek waar fietsers of voetgangers moeilijk zichtbaar waren."],
  merging:["Merging","Invoegen","Review one merge and discuss its timing.","Bespreek het moment waarop je invoegde."],
  space:["Following distance","Volgafstand","Review how you judged the space ahead.","Bespreek hoe je de afstand tot je voorligger inschatte."],
  control:["Vehicle control","Voertuigbeheersing","Practise a smooth start with your instructor.","Oefen rustig vertrekken met je begeleider."],
  parking:["Manoeuvres","Manoeuvres","Choose a parking exercise with your instructor.","Kies samen met je begeleider een parkeeroefening."],
  navigation:["Navigation","Navigatie","Preview the tricky section together before your next drive.","Bekijk het moeilijke deel samen voor de volgende rit."],
  other:["Other","Overige","Agree on one exercise together.","Kies samen één oefening."]
} as const;
const feelings = {very_good:["Very good","Heel goed"],good:["Good","Goed"],okay:["Fair","Redelijk"],difficult:["Difficult","Moeilijk"],very_difficult:["Very difficult","Heel moeilijk"]};
type Feedback={improved?:string[];reflected:boolean;feeling:string|null;self:string[];instructor:string[];focus:string[];instructorNotes:string|null;checklistNotes:string|null;checklistSource:string|null};
export type SummaryData={id:string;startedAt:string;completed?:boolean;durationSec:number;completionPct:number;truncated?:boolean;
  gps:{usableSamples:number;distanceM:number;coveredSec?:number;coveragePct:number;deviationCount?:number;deviations?:string[]}|null;
  feedback?:Feedback};
export function skillName(code:string,nl:boolean) {
  return known(code)?skills[code][nl?1:0]:code;
}
function known(code:string):code is keyof typeof skills {return Object.prototype.hasOwnProperty.call(skills,code);}

export function SmartReport({report}:{report:SummaryData}) {
  const nl=useCurrentLocale()==="nl", i=nl?1:0;
  const fmt=(date:string)=>new Date(date).toLocaleTimeString(nl?"nl-BE":"en-GB",{hour:"2-digit",minute:"2-digit"});
  const {gps,feedback:f}=report;
  const hasDistance=gps && (gps.coveredSec??0)>0;
  const count=gps?.deviationCount;
  const assessed=gps && gps.usableSamples>=3 && (gps.coveredSec??0)>=5 && count!==undefined;
  const duration=Math.floor(report.durationSec/60)+" min "+report.durationSec%60+" s";
  const fmtKm=(metres:number)=>metres<1000?metres+" m":(metres/1000).toLocaleString(nl?"nl-BE":"en-GB",{maximumFractionDigits:1})+" km";
  const labels=(codes:string[])=>codes.filter(known).map(c=>skills[c][i]).join(" · ");
  const focus=f?.focus.filter(known)??[];
  const mood=f?.feeling && Object.prototype.hasOwnProperty.call(feelings,f.feeling)?feelings[f.feeling as keyof typeof feelings][i]:null;
  return <section className="smart-drive" aria-label={nl?"Ritverslag":"Driving report"}>
    <header><strong>{nl?"Je rit":"Your drive"}</strong><span>{new Date(report.startedAt).toLocaleDateString(nl?"nl-BE":"en-GB")} · {fmt(report.startedAt)}</span></header>
    <dl>
      <div><dt>{nl?"Route gevolgd":"Route progress"}</dt><dd>{report.completed || report.completionPct>0 || hasDistance ? report.completionPct+"%" : "—"}</dd></div>
      <div><dt>{nl?"Duur":"Session time"}</dt><dd>{duration}</dd></div>
      <div><dt>{nl?"GPS-afstand":"GPS distance"}</dt><dd>{hasDistance?fmtKm(gps.distanceM):"—"}</dd></div>
      <div><dt>{nl?"Mogelijke afwijkingen":"Possible deviations"}</dt><dd>{assessed?count:"—"}</dd></div>
    </dl>
    <small>{hasDistance
      ? (nl?"GPS-dekking":"GPS time coverage")+" "+gps.coveragePct+"% · "+(nl?"Geschatte afstand en afwijkingen.":"Distance and deviations are estimates.")
      : nl?"Onvoldoende GPS-gegevens voor afstand en afwijkingen.":"Insufficient GPS data for distance and deviations."}
      {" "}{nl?"GPS beoordeelt je rijvaardigheid niet.":"GPS does not assess driving skill."}</small>
    {report.truncated&&<small>{nl?"Alleen de eerste 20.000 metingen zijn verwerkt.":"Only the first 20,000 samples are included."}</small>}
    {!!gps?.deviations?.length && <details><summary>{nl?"Tijden van afwijkingen":"When you may have left the route"}</summary>
      <p>{gps.deviations.map(fmt).join(" · ")}{gps.deviations.length<(count??0)?" …":""}</p></details>}
    <div className="smart-feedback">
      <strong>{nl?"Zelfreflectie":"Self-reflection"}</strong>
      <p>{[mood,labels(f?.self??[]),f?.checklistSource==="self"?f.checklistNotes:null].filter(Boolean).join(" · ") || (f?.reflected?(nl?"Geen aandachtspunten gemeld.":"No difficulties reported."):(nl?"Nog geen reflectie.":"No reflection saved yet."))}</p>
      {!!f?.improved?.length&&<p>{nl?"Ging beter":"Went better"} · {labels(f.improved)}</p>}
      <strong>{nl?"Feedback van je begeleider":"Instructor feedback"}</strong>
      <p>{[labels(f?.instructor??[]),f?.instructorNotes,f?.checklistSource==="instructor_reported"?f.checklistNotes:null].filter(Boolean).join(" · ") || (nl?"Geen feedback opgeslagen.":"No feedback saved.")}</p>
    </div>
    <div className="smart-focus">
      <strong>{nl?"Volgende oefenrit":"Next practice"}</strong>
      {focus.length?focus.map(code=><p key={code}>{skills[code][i+2]}</p>):<p>{count
        ? (nl?"Bespreek de mogelijke routeafwijking met je begeleider.":"Discuss the possible route deviation with your instructor.")
        : !report.completed ? (nl?"Bekijk samen waar de rit eindigde en oefen de route opnieuw.":"Review where the drive ended and practise the route again.")
        : (nl?"Kies samen één situatie om opnieuw te oefenen.":"Choose one situation to repeat with your instructor.")}</p>}
    </div>
  </section>;
}

export default function SessionSummary({id,personal=false,revision=0}:{id:string;personal?:boolean;revision?:number}) {
  const nl=useCurrentLocale()==="nl";
  const url=API+(personal?"/me/preparation/hometown-sessions/":"/practice-sessions/")+encodeURIComponent(id)+"/report";
  const [data,setData]=useState<SummaryData|null>(null);
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const clear=()=>{controller.abort();setData(null);setFailed(true);};
    window.addEventListener("routepilot-auth-change",clear);
    setFailed(false);
    void authFetch(url,{cache:"no-store",signal:controller.signal}).then(async r=>{
      if(!r.ok) throw Error();
      const payload:SummaryData=await r.json();
      if(payload.id!==id)throw Error();
      if(!controller.signal.aborted)setData(payload);
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>{controller.abort();window.removeEventListener("routepilot-auth-change",clear);};
  },[id,url,revision,retry]);
  if(failed)return <button type="button" className="guide-text" onClick={()=>setRetry(n=>n+1)}>{nl?"Ritverslag opnieuw laden":"Retry loading report"}</button>;
  return data?.id===id?<SmartReport report={data}/>:<p role="status">{nl?"Ritverslag laden…":"Loading your drive…"}</p>;
}

export function HistoryReport({id,startedAt}:{id:string;startedAt?:string}) {
  const [open,setOpen]=useState(false);
  const nl=useCurrentLocale()==="nl";
  return <details className="drive-history" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{nl?"Ritverslag":"Drive report"}{startedAt?" \u00b7 "+new Date(startedAt).toLocaleString(nl?"nl-BE":"en-GB"):""}</summary>
    {open&&<SessionSummary id={id} personal/>}
  </details>;
}
