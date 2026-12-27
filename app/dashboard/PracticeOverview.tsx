"use client";

import Link from "next/link";
import {useState} from "react";
import {labels} from "../../lib/point-skills";

type Day={date:string;completed:number;ended:number};
type Route={label:string;slug:string;reportId:string|null;reflected:boolean};
export type Overview={
  today:string;preferredName:string|null;selected:boolean;
  centre:{name:string;slug:string;routes:Route[]}|null;
  activity:Day[];
  resume:{title:string;href:string;progress:number}|null;
  assessed:number;skills:{code:string;count:number;instructor:boolean}[];
};

export function examDays(today:string,exam:string|null){
  if(!exam)return null;
  const days=(Date.parse(exam.slice(0,10))-Date.parse(today))/86400000;
  return Number.isFinite(days)?Math.round(days):null;
}

function WeeklyActivity({days,nl}:{days:Day[];nl:boolean}){
  const [selected,setSelected]=useState("");
  const current=days.find(d=>d.date===selected);
  const total=days.reduce((sum,d)=>sum+d.ended,0);
  const done=days.reduce((sum,d)=>sum+d.completed,0);
  const peak=Math.max(1,...days.map(d=>d.ended));
  const date=(day:Day,long=false)=>new Date(day.date+"T12:00:00Z").toLocaleDateString(nl?"nl-BE":"en-GB",
    long?{day:"numeric",month:"short",timeZone:"UTC"}:{weekday:"short",timeZone:"UTC"});
  const summary=(completed:number,ended:number)=>nl?`${completed} van ${ended} ritten voltooid`:`${completed} of ${ended} drives completed`;
  return <section className="dc-box dc-activity">
    <div className="dc-row"><h2>{nl?"Laatste 7 dagen":"Last 7 days"}</h2>
      <span className="dc-chip">{date(days[0],true)} – {date(days[6],true)}</span></div>
    <p aria-live="polite">{current?date(current,true)+" · "+summary(current.completed,current.ended):
      total?summary(done,total):nl?"Geen ritten beëindigd in de laatste 7 dagen.":"No drives ended in the last 7 days."}</p>
    <div className="dc-chart" role="group" aria-label={nl?"Ritten per dag":"Drives per day"}>
      {days.map(d=><button key={d.date} type="button" aria-pressed={d===current}
        aria-label={date(d,true)+" · "+summary(d.completed,d.ended)}
        onClick={()=>setSelected(current===d?"":d.date)}>
        <b>{d.ended}</b>
        <span className="dc-track"><span className="dc-stack" style={{height:100*d.ended/peak+"%"}}>
          <i style={{height:d.ended?100*d.completed/d.ended+"%":"0%"}}/>
        </span></span>
        <span>{date(d)}</span>
      </button>)}
    </div>
    <div className="dc-key"><span>{nl?"Voltooid":"Completed"}</span><span>{nl?"Eerder gestopt":"Ended early"}</span></div>
  </section>;
}

type Props={overview:Overview;exam:string|null;nl:boolean;onOpen:(id:string)=>void};
export default function PracticeOverview({overview,exam,nl,onOpen}:Props){
  const {centre,resume,skills,assessed,today}=overview;
  const days=examDays(today,exam);
  const examDate=exam&&days!==null?new Date(exam.slice(0,10)+"T12:00:00Z").toLocaleDateString(nl?"nl-BE":"en-GB",{dateStyle:"long",timeZone:"UTC"}):null;
  const routes=centre?.routes??[];
  const done=routes.filter(r=>r.reportId).length;
  const percent=routes.length?Math.round(100*done/routes.length):0;
  const review=routes.find(r=>r.reportId&&!r.reflected);
  const next=routes.find(r=>!r.reportId);
  const base=centre?"/centres/"+encodeURIComponent(centre.slug):"/centres";
  const reviewLink=(route:Route)=>"/practice/"+route.reportId+"#route-reflection";
  const action=resume?{title:resume.title,href:resume.href,label:nl?"Rit hervatten":"Continue practice"}:
    review?{title:review.label,href:reviewLink(review),label:nl?"Reflectie toevoegen":"Add reflection"}:
    next?{title:next.label,href:"/routes/"+next.slug,label:nl?"Route bekijken":"View route"}:
    routes.length?{title:"Route E",href:base+"#route-e",label:nl?"Route E bekijken":"Explore Route E"}:null;
  return <div className="dc-overview">
    <section className="dc-lead">
      <div className="dc-lead-copy">
        <span className="dc-kicker">{resume?(nl?"Actieve oefenrit":"Active practice"):nl?"Volgende stap":"Next step"}</span>
        <h2>{action?.title??(nl?"Kies je examencentrum":"Choose your exam centre")}</h2>
        <p>{resume?(resume.progress+"% · "+(nl?"Schakel GPS opnieuw in zodra je geparkeerd staat.":"Re-enable GPS while parked.")):
          !action?(nl?"Sla je centrum op om je voortgang te volgen.":"Save a centre to track your fixed routes."):
          review?(nl?"Bewaar één reflectie na je rit.":"Save one reflection after your drive."):
          next?(nl?"Volgende vaste route in ":"Next fixed route at ")+centre?.name:
          (nl?"Alle vaste routes en reflecties zijn voltooid.":"All fixed routes and reflections complete.")}</p>
        {action?<Link href={action.href} className="dc-primary">{action.label} <span>→</span></Link>:
          <button type="button" className="dc-primary" onClick={()=>onOpen("profile")}>{nl?"Profiel instellen":"Set up profile"} →</button>}
      </div>
      <div className="dc-ring" style={{background:`conic-gradient(#ffca72 ${percent}%, #ffffff25 0)`}}>
        <div><b>{routes.length?percent+"%":"—"}</b><small>{nl?"Vaste routes":"Fixed routes"}</small></div>
      </div>
    </section>
    <section className="dc-box dc-exam">
      <span className="dc-kicker">{nl?"Praktijkexamen":"Driving exam"}</span>
      <h2>{days===null?(nl?"Nog geen datum":"No date set"):days<0?(nl?"Datum verstreken":"Date passed"):
        days===0?(nl?"Vandaag":"Today"):days===1?(nl?"Morgen":"Tomorrow"):
        days+(nl?" dagen te gaan":" days to go")}</h2>
      <p>{examDate??(nl?"Stel je datum in voor de aftelling.":"Add your exam date to start the countdown.")}</p>
      <button type="button" className="dc-link" onClick={()=>onOpen("reminders")}>{examDate?(nl?"Datum wijzigen":"Edit date"):(nl?"Datum instellen":"Set exam date")} →</button>
    </section>
    <section className="dc-box dc-fixed">
      <div className="dc-row">
        <div><span className="dc-kicker">{overview.selected?(nl?"Mijn centrum":"My centre"):(nl?"Recent centrum":"Recent centre")}</span>
          <h2>{centre?<Link href={base}>{centre.name} ↗</Link>:nl?"Geen centrum gekozen":"No centre selected"}</h2></div>
        <button type="button" className="dc-link" onClick={()=>onOpen("profile")}>{nl?"Centrum kiezen":"Select centre"}</button>
      </div>
      {routes.length>0&&<>
        <p>{done}/{routes.length} {nl?"vaste routes voltooid":"fixed routes completed"} · {nl?"Je routevoortgang is geen rijscore.":"Route progress doesn’t measure driving skill."}</p>
        <div className="dc-steps">{routes.map((route,i)=><Link key={route.slug}
          className={route.reportId?"is-done":""} href={route.reportId?reviewLink(route):"/routes/"+route.slug}>
          <b>{route.reportId?"✓":i+1}</b><span>{route.label}
            <small>{route.reflected?(nl?"Voltooid · Verslag":"Completed · Report"):route.reportId?
              (nl?"Voltooid · Reflectie toevoegen":"Completed · Add reflection"):(nl?"Route bekijken":"View route")}</small></span>
        </Link>)}</div>
      </>}
    </section>
    <WeeklyActivity days={overview.activity} nl={nl}/>
    <section className="dc-box dc-skills">
      <h2>{nl?"Aandachtspunten":"Skills to practise"}</h2>
      <p>{skills.length?(nl?"Op basis van recente reflecties en feedback.":"Based on recent reflections and feedback."):
        nl?"Voeg een reflectie toe na een rit om hier aandachtspunten te zien.":"Report difficulties after a drive to see your practice priorities here."}</p>
      {skills.map(s=><div key={s.code} className="dc-skill">
        <div className="dc-row"><b>{labels[s.code]?.[nl?1:0]??s.code}</b>
          <span>{s.instructor&&(nl?"Met begeleider · ":"Instructor input · ")}{s.count}/{assessed}</span></div>
        <div><i style={{width:100*s.count/Math.max(1,assessed)+"%"}}/></div>
      </div>)}
      <button type="button" className="dc-link" onClick={()=>onOpen("personal")}>{nl?"Bekijk je oefenplan":"View practice plan"} →</button>
    </section>
  </div>;
}
