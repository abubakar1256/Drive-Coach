"use client";

import Link from "next/link";
import {useEffect, useRef, useState} from "react";
import {authFetch} from "../../lib/clientSession";
import {useCurrentLocale} from "../../lib/useLocale";
import "./route-e.css";

import {labels} from "../../lib/point-skills";
type Series={
  wait?:{reason:"cooldown"|"allowance";remainingMs:number}|null;
  series:string;ownerId:string;steps:{letter:string;slug:string;done:boolean;sessionId:string|null;reflected:boolean;skills:string[]}[];
  practiceBased?:boolean;reviewed:boolean;complete:boolean;focus:string[];extra:string[];pointCount:number;configured:boolean;latestId:string|null;
};
const API=process.env.NEXT_PUBLIC_API_URL??"/api/v1";

export default function RouteEPanel({slug,routeCount,paid,checking,accessError=false}:{slug:string;routeCount:number;paid:boolean;checking:boolean;accessError?:boolean}){
  const nl=useCurrentLocale()==="nl";
  const [data,setData]=useState<Series|null>(null), [error,setError]=useState("");
  const [focus,setFocus]=useState<string[]>([]), [parked,setParked]=useState(false), [editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false),[retry,refresh]=useState(0);
  const [deadline,setDeadline]=useState(0),[clock,setClock]=useState(0);
  const remaining=Math.max(0,Math.ceil((deadline-clock)/1000));
  function syncWait(status:Series) {
    const now=Date.now();
    setClock(now);setDeadline(now+(status.wait?.remainingMs??0));
  }
  useEffect(()=>{
    if(!deadline || !data?.wait || deadline<=Date.now()) {setClock(Date.now());return;}
    const tick=()=>{
      const now=Date.now();
      setClock(now);
      if(now>=deadline)window.clearInterval(id);
    };
    const id=window.setInterval(tick,data.wait.reason==="allowance" && deadline-Date.now()>300000 ? 10000:1000);
    return ()=>window.clearInterval(id);
  },[deadline,data?.wait]);
  const epoch=useRef(0),key=useRef("");
  const url=API+"/me/preparation/centres/"+encodeURIComponent(slug)+"/route-e";
  const skill=(code:string)=>labels[code]?.[nl?1:0]??code;
  const failure=nl?"Je voortgang kon niet worden geladen.":"Could not load your progress.";
  useEffect(()=>{
    const n=++epoch.current;
    setData(null);setError("");setParked(false);setBusy(false);key.current="";
    if(!paid) return;
    const controller=new AbortController();
    void authFetch(url,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok) throw Error();
      const status:Series=await response.json();
      if(n!==epoch.current) return;
      setData(status);syncWait(status);setEditing(!status.reviewed);
      setFocus(status.reviewed?status.focus:[...new Set(status.steps.flatMap(s=>s.skills))]);
    }).catch(()=>{if(n===epoch.current)setError(failure);});
    return ()=>{epoch.current++;controller.abort();};
  },[paid,url,retry,failure]);

  async function submit(review:boolean){
    if(!data||busy||!parked||(!review&&remaining>0))return;
    const n=epoch.current;
    setBusy(true);setError("");
    try{
      if(!review && !key.current) key.current=crypto.randomUUID();
      const body={series:data.series,ownerId:data.ownerId,parked,...(review?{focus}:{requestKey:key.current,consent:true})};
      const response=await authFetch(url+(review?"/reflection":nl?"?language=nl":""),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result=await response.json();
      if(n!==epoch.current)return;
      if(!response.ok){
        key.current="";
        if(!review && [400,429].includes(response.status)) {
          const updated=await authFetch(url,{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null);
          if(n!==epoch.current)return;
          if(updated && updated.ownerId===data.ownerId && updated.series===data.series){
            setData(updated);syncWait(updated);
            if(response.status===429 && updated.wait)return;
          }
        }
        if(response.status===429)throw Error(nl?"Vernieuw de pagina om de wachttijd te controleren.":"Refresh to check when you can request another drive.");
        if(response.status===400&&!review)throw Error(nl?"Geen nieuwe rit van 23–27 minuten gevonden. Je vorige route blijft bewaard.":"No new 23–27 minute drive passed the checks. Your previous route is saved.");
        throw Error(nl?"Controleer je toegang en vernieuw je voortgang.":result.message||failure);
      }
      if(review){setData(result);syncWait(result);setFocus(result.focus);setEditing(false);key.current="";}
      else window.location.assign("/hometown/"+encodeURIComponent(result.id));
    }catch(e){if(n===epoch.current)setError(e instanceof Error?e.message:failure);}
    finally{if(n===epoch.current)setBusy(false);}
  }

  useEffect(() => {
    function reveal() {
      if (window.location.hash !== "#route-e") return;
      const panel = document.getElementById("route-e");
      if (panel instanceof HTMLDetailsElement) {
        panel.open = true;
        panel.scrollIntoView({block:"start"});
      }
    }
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [slug]);

  const count = data?.steps.filter(step => step.reflected).length ?? 0;
  const total = data?.steps.length ?? routeCount;
  const routeRange = total === 1 ? "Route A" : `A–${"ABCD"[total-1]}`;
  const units = total === 1 ? (nl ? "reflectie" : "reflection") : (nl ? "reflecties" : "reflections");
  const status = accessError || (error && !data) ? (nl ? "Opnieuw proberen" : "Retry")
    : checking || (paid && !data) ? "…"
    : !paid ? (nl ? "Vergrendeld" : "Locked")
    : data?.latestId ? (nl ? "Bekijk route" : "View route")
    : data?.reviewed ? (nl ? "Bekijk opties" : "View options")
    : `${count}/${total} ${units}`;

  return <details id="route-e" className="route-e">
    <summary className="centre-run">
      <strong>Route E</strong>
      <span>{nl ? "Persoonlijk" : "Personalized"}</span>
      <span className="centre-progress">{status}</span>
    </summary>
    <div className="route-e-content">
    <p>{nl
      ? `Voltooi ${routeRange} met GPS. Vul na elke rit één zelfreflectie in zodra je veilig geparkeerd staat.`
      : `Finish ${routeRange} with GPS. Once parked, save one self-reflection per route to unlock Route E.`}</p>
    {accessError ? <p>{nl?"Controleer hierboven je toegang opnieuw.":"Retry the access check above."}</p> : checking||paid&&!data&&!error?<p role="status">{nl?"Voortgang laden…":"Loading progress…"}</p>:!paid?
      <Link href="/#pricing">{nl?"Kies Basic voor dit centrum of Premium":"Choose Basic for this centre or Premium"} →</Link>:data&&<>
      <div className="series-steps">{data.steps.map(step=><Link key={step.letter} href={step.done&&step.sessionId?"/practice/"+step.sessionId+"#route-reflection":"/routes/"+step.slug}>
        <strong>Route {step.letter} {step.reflected?"✓":"→"}</strong>
        <small>{!step.done?(nl?"Nog te rijden":"To practise"):step.reflected?(nl?"Reflectie opgeslagen":"Reflection saved"):(nl?"Zelfreflectie invullen":"Add self-reflection")}</small>
        {step.reflected && <small>{step.skills.map(skill).join(" · ")}</small>}
      </Link>)}</div>
      {data.latestId&&<Link className="route-action route-action-maps" href={"/hometown/"+data.latestId}>{nl?"Open je laatste Route E":"Open your latest Route E"} →</Link>}
      {!data.complete?<p>{nl?"Alleen volledige ritten met GPS-registratie in Drive Coach tellen mee. Een rit stoppen of Google Maps openen is niet genoeg.":"Only completed drives tracked by Drive Coach count. Ending early or opening Google Maps alone won’t count."}</p>:!data.reviewed?
        <p>{nl?"Open een voltooide rit om je reflectie toe te voegen.":"Open a completed drive above to add its missing reflection."}</p>:<>
        {data.extra.length>0&&<p>{nl?"Laatste feedback op E":"Latest feedback on E"} · {data.extra.map(skill).join(", ")}</p>}
        {editing?<fieldset disabled={busy}><legend>{nl?"Oefendoelen aanpassen":"Adjust practice goals"}</legend>
          <p>{nl?"Pas je selectie aan. Laat alles leeg voor een algemene oefenrit.":"Adjust the highlighted skills or leave them blank for general practice."}</p>
          <div className="series-focus">{Object.keys(labels).map(code=><button key={code} type="button" aria-pressed={focus.includes(code)}
            onClick={()=>setFocus(list=>list.includes(code)?list.filter(k=>k!==code):[...list,code])}>{focus.includes(code)?"✓ ":""}{skill(code)}</button>)}</div>
        </fieldset>:<p><strong>{nl?"Mijn focus":"My focus"} · </strong>{data.focus.map(skill).join(", ")||(nl?"Algemene oefening":"General practice")} <button className="series-edit" disabled={busy} onClick={()=>setEditing(true)}>{nl?"Aanpassen":"Adjust focus"}</button></p>}
        {!editing&&<p>{data.pointCount<2?(nl?"Er zijn nog onvoldoende gecontroleerde punten of een vertrekpunt ontbreekt.":"This centre still needs a reviewed start or more verified points."):!data.configured?(nl?"Routegeneratie is tijdelijk gepauzeerd.":"New route generation is paused."):data.practiceBased?
          (nl?"Route E gebruikt oefenwegen van dit centrum en keert terug naar het startpunt van Route A.":"Route E uses this centre’s practice roads and returns to the start of Route A."):(nl?
          `We kiezen 2–3 van ${data.pointCount} gecontroleerde punten en keren terug naar het vertrekpunt. We zoeken naar rotondes, kruispunten en rijstrookwissels waar mogelijk. Andere doelen bespreek je met je begeleider.`:
          `We’ll select 2–3 of ${data.pointCount} reviewed points and return to the start. We look for reported roundabouts, junctions and merges where possible. Review other goals with your instructor.`)}</p>}
        <label className="series-parked"><input type="checkbox" disabled={busy} checked={parked} onChange={e=>setParked(e.target.checked)}/>{nl?"Ik sta veilig geparkeerd of rij niet.":"I’m safely parked or not driving."}</label>
        {editing?<button className="button" disabled={!parked||busy} onClick={()=>void submit(true)}>{nl?"Doelen opslaan":"Save focus"} →</button>:
        data.configured&&data.pointCount>=2&&<>
        {remaining>0 && <div className="series-wait">
          {data.wait?.reason==="allowance" ? <>
            {nl?"De gedeelde routelimiet is bereikt. Probeer opnieuw vanaf ":"Shared routing limit reached. Try again from "}
            <strong>{new Date(deadline).toLocaleString(nl?"nl-BE":"en-GB",{dateStyle:"medium",timeStyle:"short"})}</strong>
          </> : <>
            {nl?"Nieuwe Route E mogelijk over ":"Next Route E available in "}
            <strong role="timer">{Math.floor(remaining/60)}:{String(remaining%60).padStart(2,"0")}</strong>
          </>}
          {data.latestId && <small>{nl?"Je kunt je opgeslagen route nu al rijden.":"You can practise your saved route now."}</small>}
        </div>}
        <button className="button" disabled={!parked||busy||remaining>0} onClick={()=>void submit(false)}>{busy?(nl?"Wegen controleren…":"Checking roads…"):data.latestId?(nl?"Andere Route E maken":"Change Route E"):(nl?"Route E maken":"Create Route E")} →</button>
        <small>{nl?"Mapbox controleert de wegen en rijtijd (23–27 min). Tussen twee aanvragen zit vijf minuten.":"Mapbox checks roads and driving time (23–27 min). Allow five minutes between requests."}</small></>}
      </>}
    </>}
    {error&&<p role="alert">{error} <button className="series-edit" disabled={busy} onClick={()=>refresh(r=>r+1)}>{nl?"Vernieuwen":"Refresh"}</button></p>}
    </div>
  </details>;
}
