"use client";

import {useEffect,useState} from "react";
import {authFetch} from "../../lib/clientSession";
import {useCurrentLocale} from "../../lib/useLocale";

const API=process.env.NEXT_PUBLIC_API_URL??"/api/v1";

export default function ReminderSettings(){
  const nl=useCurrentLocale()==="nl";
  const [enabled,setEnabled]=useState(false);
  const [exam,setExam]=useState("");
  const [practice,setPractice]=useState("");
  const [state,setState]=useState<"loading"|"unavailable"|"ready"|"saving"|"saved"|"failed">("loading");
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setState("loading");
    void authFetch(API+"/me/notifications/preferences",{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw Error();
        const p=await response.json();
        if(controller.signal.aborted)return;
        const d=p.practiceReminderAt?new Date(p.practiceReminderAt):null;
        setPractice(d?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16):"");
        setExam(p.examDate?.slice(0,10)??"");
        setEnabled(p.remindersEnabled);
        setState("ready");
      }).catch(()=>{if(!controller.signal.aborted)setState("unavailable");});
    return ()=>controller.abort();
  },[retry]);

  if(state==="loading")return <p role="status">{nl?"Laden…":"Loading…"}</p>;
  if(state==="unavailable")return <p role="alert">
    {nl?"Instellingen niet beschikbaar.":"Reminder settings unavailable."}{" "}
    <button className="dc-link" onClick={()=>setRetry(n=>n+1)}>{nl?"Opnieuw proberen":"Retry"}</button>
  </p>;
  const busy=state==="saving";
  return <form className="dashboard-card dashboard-wide platform-workspace" onChange={()=>setState("ready")}
    onSubmit={async event=>{
      event.preventDefault();
      if(busy)return;
      setState("saving");
      try {
        const response=await authFetch(API+"/me/notifications/preferences",{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({remindersEnabled:enabled,examDate:exam?exam+"T12:00:00.000Z":null,
            practiceReminderAt:practice?new Date(practice).toISOString():null})
        });
        if(!response.ok)throw Error();
        setState("saved");
        window.dispatchEvent(new Event("routepilot-reminder-change"));
      }catch{setState("failed");}
    }}>
    <p>{nl?"Sla de examendatum op voor de aftelling. Herinneringen in je inbox zijn optioneel.":"Save your exam date for the countdown. Inbox reminders are optional."}</p>
    <div className="platform-form-grid">
      <label>{nl?"Examendatum":"Exam date"}<input disabled={busy} type="date" value={exam} onChange={e=>setExam(e.target.value)}/></label>
      <label>{nl?"Oefenmoment":"Practice time"}<input disabled={busy} type="datetime-local" value={practice} onChange={e=>setPractice(e.target.value)}/></label>
      <label><input disabled={busy} type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>{nl?"Herinneringen inschakelen":"Enable reminders"}</label>
    </div>
    <button className="button button-small" disabled={busy}>{nl?"Opslaan":"Save settings"}</button>
    <p role="status">{state==="saved"?(nl?"Instellingen opgeslagen.":"Settings saved."):state==="failed"?(nl?"Opslaan mislukt. Probeer opnieuw.":"Could not save. Try again."):""}</p>
  </form>;
}
