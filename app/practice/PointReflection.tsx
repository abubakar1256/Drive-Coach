"use client";

import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {authFetch} from "../../lib/clientSession";
import {useCurrentLocale} from "../../lib/useLocale";
import {labels} from "../../lib/point-skills";
import {localizeText} from "../../lib/localizeContent";
import "./point-reflection.css";

const API=process.env.NEXT_PUBLIC_API_URL??"/api/v1";
type Answer={number:number;rating:"good"|"practice"|"unsure";skills:string[]};
type Queue={id:string;centre:string;paid:boolean;completed:boolean;total:number;visited:number;
  answers:Answer[];next:{number:number;title:string}|null};
type Series={ownerId:string;series:string;configured:boolean;complete:boolean;reviewed:boolean;pointCount:number;
  wait:unknown;latestId:string|null;steps:{sessionId:string;total:number;answered:number}[]};

export default function PointReflection({sessionId,onSelect}:{sessionId:string;onSelect?:(index:number)=>void}) {
  const nl=useCurrentLocale()==="nl";
  const [queue,setQueue]=useState<Queue|null>(null);
  const [parked,setParked]=useState(false);
  const [rating,setRating]=useState<Answer["rating"]|null>(null);
  const [skills,setSkills]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [offer,setOffer]=useState<Series|null>(null);
  const [notice,setNotice]=useState(false);
  const epoch=useRef(0);
  const panel=useRef<HTMLElement>(null);
  const url=API+"/practice-sessions/"+encodeURIComponent(sessionId)+"/points";
  const next=queue?.next;
  const seriesPath=queue?"/me/preparation/centres/"+encodeURIComponent(queue.centre)+"/route-e":"";
  const centreHref="/centres/"+encodeURIComponent(queue?.centre??"")+"#route-e";
  useEffect(()=>{
    const n=++epoch.current;
    setQueue(null);setBusy(false);setError(false);setParked(false);setSkills([]);setRating(null);setNotice(false);
    void authFetch(url,{cache:"no-store"}).then(async r=>{
      if(!r.ok)throw Error();
      const data:Queue=await r.json();
      if(n===epoch.current && data.id===sessionId)setQueue(data);
    }).catch(()=>{if(n===epoch.current)setError(true);});
    return ()=>{epoch.current++;};
  },[url,retry,sessionId]);

  useEffect(()=>{
    if(queue?.id && window.location.hash==="#point-review")panel.current?.scrollIntoView({block:"start"});
  },[queue?.id]);

  useEffect(()=>{
    if(parked && next) onSelect?.(next.number-1);
  },[parked,next,onSelect]);

  // Only offer a combined submit when this answer will finish the full series.
  useEffect(()=>{
    setOffer(null);
    if(!queue?.completed || !queue.paid || queue.next?.number!==queue.total)return;
    let active=true;
    void authFetch(API+seriesPath,{cache:"no-store"}).then(async r=>{
      if(!r.ok)return;
      const s:Series=await r.json();
      if(active && s.complete && s.configured && s.pointCount>=2 && !s.wait && !s.latestId &&
        s.steps.some(step=>step.sessionId===sessionId && step.answered===step.total-1) &&
        s.steps.every(step=>step.sessionId===sessionId || step.answered===step.total)) setOffer(s);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[queue,seriesPath,sessionId]);

  async function submit(create:boolean){
    if(!queue || !next || !parked || busy || !rating || (rating==="practice"&&!skills.length))return;
    const n=epoch.current;
    setBusy(true);setError(false);
    const post=(endpoint:string,body:object)=>authFetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    let saved=false;
    try{
      const r=await post(url,{number:next.number,rating,skills,parked});
      if(!r.ok)throw Error();
      const updated:Queue=await r.json();
      if(n!==epoch.current || updated.id!==sessionId)return;
      setQueue(updated);setRating(null);setSkills([]);saved=true;
      if(create && offer && !updated.next && updated.answers.length===updated.total){
        const result=await post(API+seriesPath,{ownerId:offer.ownerId,series:offer.series,requestKey:crypto.randomUUID(),consent:true,parked});
        if(!result.ok)throw Error();
        const route=await result.json();
        if(!route.id)throw Error();
        if(n===epoch.current)window.location.assign("/hometown/"+encodeURIComponent(route.id));
      }
    }catch{
      if(n===epoch.current){if(saved)setNotice(true);else setError(true);}
    }finally{if(n===epoch.current)setBusy(false);}
  }

  if(!queue && !error)return null;
  const ready=!!rating && (rating!=="practice"||skills.length>0);
  const saved=queue?.answers.length??0;
  const canCreate=!!offer && next?.number===queue?.total;
  const ratings=[["good",nl?"Ging goed":"Went well"],["practice",nl?"Meer oefenen":"Needs practice"],["unsure",nl?"Weet ik niet":"Not sure"]] as const;
  return <section ref={panel} className="point-review" id="point-review" aria-label={nl?"Puntreflectie":"Point reflection"}>
    <header><strong>{nl?"Zelfreflectie per punt":"Point-by-point reflection"}</strong>
      {queue && <span>{saved} / {queue.total}</span>}</header>
    {queue && <>
      <progress aria-label={nl?"Opgeslagen antwoorden":"Saved answers"} value={saved} max={queue.total}/>
      <div aria-live="polite">
        {next ? <h3>{nl?"Punt":"Point"} {next.number} · {localizeText(next.title,nl?"nl":"en")}</h3> :
          <p>{saved===queue.total?(nl?"Alle antwoorden opgeslagen.":"All point reflections saved."):
            (nl?"Geen openstaande punten. Rijd verder met GPS om nieuwe punten te registreren.":"You’re caught up. Only points visited with GPS can be reviewed.")}</p>}
      </div>
      {next && <>
        <label className="point-park"><input type="checkbox" checked={parked} disabled={busy} onChange={e=>setParked(e.target.checked)}/>
          {nl?"Ik sta veilig geparkeerd.":"I’m safely parked."}</label>
        {!parked?<p>{nl?"Je antwoorden worden één voor één opgeslagen. Sluit de reflectie voordat je verder rijdt.":"Review one point at a time. Your answers are saved as you go. Close the review before driving again."}</p>:
        <fieldset disabled={busy}>
          <legend>{nl?"Hoe ging dit punt?":"How did this point go?"}</legend>
          <div className="point-options">{ratings.map(([code,label])=>
            <button type="button" key={code} aria-pressed={rating===code} onClick={()=>{setRating(code);if(code!=="practice")setSkills([]);}}>{label}</button>)}</div>
          {rating==="practice" && <>
            <p>{nl?"Kies één of meer aandachtspunten.":"Choose one or more skills to practise."}</p>
            <div className="point-options">{Object.entries(labels).map(([code,label])=>
              <button type="button" key={code} aria-pressed={skills.includes(code)}
                onClick={()=>setSkills(list=>list.includes(code)?list.filter(s=>s!==code):[...list,code])}>
                {skills.includes(code)?"✓ ":""}{label[nl?1:0]}</button>)}</div>
          </>}
          {canCreate && <p>{nl?"Je laatste antwoord. Maak nu een persoonlijke rit met Mapbox of bewaar je antwoord voor later.":"Last answer for A–D. Create your personal drive with Mapbox now or save your answer for later."}</p>}
          <button className="button" type="button" disabled={!ready} onClick={()=>void submit(canCreate)}>
            {busy?(nl?"Bezig…":"Saving…"):canCreate?(nl?"Verstuur en maak Route E":"Submit & create Route E"):
              next.number<queue.visited?(nl?"Verstuur en ga verder":"Submit & next point"):(nl?"Antwoord opslaan":"Submit reflection")} →</button>
          {canCreate && <button type="button" className="point-later" disabled={!ready} onClick={()=>void submit(false)}>{nl?"Alleen opslaan":"Save only"}</button>}
        </fieldset>}
      </>}
      {busy && !next && <p role="status">{nl?"Route E wordt gecontroleerd…":"Checking Route E…"}</p>}
      {notice && <p role="alert">{nl?"Je antwoord is bewaard. Controleer de beschikbaarheid van Route E.":"Answer saved. Route E could not be opened. Check availability at your centre."}</p>}
      {queue.completed && queue.paid && !busy && <Link href={centreHref}>{nl?"Bekijk A–D en Route E":"Review A–D and Route E"} →</Link>}
      {saved>0 && <details><summary>{nl?"Mijn antwoorden":"My saved answers"} ({saved})</summary>
        <ol>{queue.answers.map(a=><li key={a.number}>{ratings.find(([k])=>k===a.rating)?.[1]} {a.skills.map(k=>labels[k]?.[nl?1:0]).join(", ")}</li>)}</ol>
      </details>}
    </>}
    {error && <p role="alert">{nl?"Controleer je verbinding en toegang.":"Check your connection and route access."} <button type="button" onClick={()=>setRetry(v=>v+1)}>{nl?"Opnieuw laden":"Reload saved answers"}</button></p>}
  </section>;
}
