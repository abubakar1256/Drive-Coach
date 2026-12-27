"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import NotificationsPanel from "./NotificationsPanel";
import PartnershipPanel from "./PartnershipPanel";
import SchoolLearningPanel from "./SchoolLearningPanel";
import ReminderSettings from "./ReminderSettings";
import PreparationProfilePanel from "./PreparationProfilePanel";
import PersonalizedPracticePanel from "./PersonalizedPracticePanel";
import { useLocaleMessages } from "../../lib/useLocale";
import { useCurrentLocale, useSiteCopy } from "../../lib/useLocale";
import { authFetch, loginRedirectPath, SessionExpiredError } from "../../lib/clientSession";

import PracticeOverview, {type Overview} from "./PracticeOverview";
import "./overview.css";
import { usePlanAccess } from "../PlanAccess";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

type DashboardData = {
  overview?:Overview;
  user: { id:string;examDate:string|null; email: string; displayName: string | null; createdAt: string };
  subscription: { status: string; plan: string; expiresAt: string | null };
  stats: { favoriteCount: number; sessionCount: number; completedSessions: number; averageProgress: number };
  favorites: Array<{ routeId: string; slug: string; name: string; centreName: string; city: string; durationMin: number | null; pointCount: number }>;
  sessions: Array<{ id: string; routeId: string; startedAt: string; completedAt: string | null; completionPct: number; completionKind?: string; route: { slug: string; name: string; centreName: string }; reflection?: { flaggedSpeeding?: boolean; missedRightOfWay?: boolean; observedSpeedKph?: number | null; speedLimitKph?: number | null } }>;
  recommendations: Array<{ skill: string; message: string }>;
};

export default function DashboardPanel() {
  const router = useRouter();
  const { plan: currentPlan, state: planState } = usePlanAccess();
  const copy = useLocaleMessages();
  const locale = useCurrentLocale();
  const dashboardCopy = useSiteCopy().dashboard;
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const [retry,setRetry]=useState(0);
  const nl=locale==="nl";
  useEffect(()=>{
    let current:AbortController|undefined;
    async function load(){
      current?.abort();
      const controller=current=new AbortController();
      if(!sessionStorage.getItem("routepilot.accessToken")){router.replace(loginRedirectPath());return;}
      try{
        const r=await authFetch(API+"/me/dashboard",{cache:"no-store",signal:controller.signal});
        if(!r.ok)throw Error();
        const payload=await r.json();
        if(!controller.signal.aborted){setData(payload);setError("");}
      }catch(e){
        if(controller.signal.aborted)return;
        if(e instanceof SessionExpiredError){router.replace(loginRedirectPath());return;}
        setError(nl?"Je dashboard kon niet worden geladen.":"Unable to update your dashboard.");
      }finally{if(!controller.signal.aborted)setLoading(false);}
    }
    const changed=()=>{setData(null);setLoading(true);setError("");void load();};
    const events=["routepilot-preparation-change","routepilot-reminder-change","focus"];
    const clock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Brussels"});
    let day=clock.format(new Date());
    const timer=window.setInterval(()=>{
      const next=clock.format(new Date());
      if(day!==next){day=next;void load();}
    },60000);
    events.forEach(name=>window.addEventListener(name,load));
    window.addEventListener("routepilot-auth-change",changed);
    void load();
    return ()=>{
      current?.abort();
      window.clearInterval(timer);
      events.forEach(name=>window.removeEventListener(name,load));
      window.removeEventListener("routepilot-auth-change",changed);
    };
  },[router,retry,nl]);

  function openPanel(id:string,target?:string){
    const panel=document.getElementById("dc-"+id);
    if(!(panel instanceof HTMLDetailsElement))return;
    panel.open=true;
    panel.querySelector("summary")?.focus({preventScroll:true});
    const section=target?document.getElementById(target):null;
    (section??panel).scrollIntoView({block:"start"});
  }

  useEffect(()=>{
    if(!data)return;
    function reveal(){
      const hash=location.hash.slice(1);
      if(hash==="preparation-profile-heading")openPanel("profile");
      else if(hash.startsWith("dc-"))openPanel(hash.slice(3));
    }
    reveal();
    window.addEventListener("hashchange",reveal);
    return ()=>window.removeEventListener("hashchange",reveal);
  },[data?.user.id]);

  if(loading)return <div className="dashboard-state" role="status">{nl?"Je dashboard laden…":"Loading your dashboard…"}</div>;
  const warning=error&&<div role="alert" className="dc-warning">{error} <button className="dc-link" onClick={()=>setRetry(n=>n+1)}>{nl?"Opnieuw proberen":"Retry"}</button></div>;
  if(!data)return <div className="dashboard-state dashboard-error">{warning}</div>;
  const firstName=(data.overview?.preferredName||data.user.displayName||"").trim().split(/\s+/)[0];
  return <div className="dashboard-content dc-home" key={data.user.id}>
    <header className="dc-heading">
      <div><span className="dc-kicker">{nl?"Mijn dashboard":"My dashboard"}</span>
        <h1>{nl?"Welkom terug":"Welcome back"}{firstName?", "+firstName:""}<em>.</em></h1>
      </div>
      <Link href="/centres" className="dc-link">{nl?"Alle centra":"All test centres"} ↗</Link>
    </header>
    {warning}
    {data.overview&&<PracticeOverview overview={data.overview} exam={data.user.examDate} nl={nl} onOpen={openPanel}/>}
    <div className="dc-totals">
      <span><b>{data.stats.sessionCount}</b> {copy.practiceSessions}</span>
      <span><b>{data.stats.completedSessions}</b> {copy.completedDrives}</span>
      <span><b>{data.stats.favoriteCount}</b> {copy.savedRoutes}</span>
    </div>
    <div className="dc-folds">
      <details id="dc-drives" open>
        <summary>{nl?"Recente centrumritten en verslagen":"Recent centre drives & reports"}</summary>
        <section className="dashboard-card dashboard-wide"><div className="dashboard-card-title"><div><span className="small-label">{copy.practiceHistory.toUpperCase()}</span><h2>{copy.recentDrives}</h2></div><span className="history-caption">{dashboardCopy.reflect}</span></div>{data.sessions.length ? <div className="session-list">{data.sessions.map((session) => <div className="session-row" key={session.id}><div className="session-date">{new Date(session.startedAt).toLocaleDateString(locale === "nl" ? "nl-BE" : "en-GB", { day: "numeric", month: "short" })}</div><div className="session-route"><strong>{session.route.name}</strong><small>{session.route.centreName}{session.reflection?.observedSpeedKph && session.reflection.speedLimitKph ? ` · ${session.reflection.observedSpeedKph}/${session.reflection.speedLimitKph} km/h noted` : session.reflection?.flaggedSpeeding ? (locale === "nl" ? " · focus op snelheid" : " · speed focus") : ""}</small></div><div className="session-progress"><span><i style={{ width: `${session.completionPct}%` }} /></span><small>{session.completionPct}%{session.completionKind === "COMPLETED" ? ` · ${dashboardCopy.complete}` : session.completedAt ? (locale === "nl" ? " · Beëindigd" : " · Ended") : ` · ${dashboardCopy.inProgress}`}</small></div>{session.completedAt?<Link href={`/practice/${session.id}`}>{locale==="nl"?"Verslag":"Report"} →</Link>:<Link href={`/routes/${session.route.slug}`}>{locale === "nl" ? "Openen" : "Open"} →</Link>}</div>)}</div> : <div className="empty-dashboard"><p>{locale === "nl" ? "Je eerste oefenrit verschijnt hier." : "Your first practice drive will appear here."}</p><Link href="/centres">{locale === "nl" ? "Start een oefenrit" : "Start a session"} ↗</Link></div>}</section>
        <button className="dc-link" onClick={()=>openPanel("personal","dc-library")}>{nl?"Route E en lokale ritverslagen":"Route E & hometown reports"} →</button>
      </details>
      <details id="dc-saved"><summary>{copy.savedRoutes} · {data.stats.favoriteCount}</summary>
        <section className="dashboard-card dashboard-wide"><div className="dashboard-card-title"><div><span className="small-label">{copy.savedRoutes.toUpperCase()}</span><h2>{copy.savedRoutesTitle}</h2></div><Link href="/centres">{copy.browseAll} ↗</Link></div>{data.favorites.length ? <div className="saved-route-list">{data.favorites.map((favorite) => <Link className="saved-route" href={`/routes/${favorite.slug}`} key={favorite.routeId}><span className="saved-route-pin">↗</span><span><strong>{favorite.name}</strong><small>{favorite.centreName}{favorite.durationMin ? ` · ${favorite.durationMin} min` : ""}</small></span><span className="saved-route-arrow">→</span></Link>)}</div> : <div className="empty-dashboard"><p>{dashboardCopy.noSaved}</p><Link href="/centres">{dashboardCopy.findCentre} ↗</Link></div>}</section>
      </details>
      <details id="dc-profile"><summary>{nl?"Mijn profiel en examencentrum":"My profile & exam centre"}</summary><PreparationProfilePanel/></details>
      <details id="dc-personal"><summary>{nl?"Oefenplan en persoonlijke ritten":"Practice plan & private drives"}</summary>
        <PersonalizedPracticePanel/>
        <section className="dashboard-card recommendation-card"><div className="dashboard-card-title"><div><span className="small-label">{copy.yourNextFocus.toUpperCase()}</span><h2>{dashboardCopy.smallHabits}</h2></div><span className="dashboard-icon">✦</span></div><div className="recommendation-list">{data.recommendations.map((item) => <article key={item.skill}><span>→</span><div><strong>{item.skill}</strong><p>{item.message}</p></div></article>)}</div></section>
      </details>
      <details id="dc-reminders"><summary>{nl?"Examendatum en herinneringen":"Exam date & reminders"}</summary><ReminderSettings/></details>
      <details id="dc-inbox"><summary>{nl?"Meldingen":"Notifications"}</summary><NotificationsPanel/></details>
      <details id="dc-account"><summary>{nl?"Abonnement en account":"Plan & account"} · {planState==="ready"?currentPlan:"…"}</summary>
        <section className="dashboard-card subscription-dashboard-card"><span className="small-label">{dashboardCopy.access}</span><h2>{planState === "ready" ? currentPlan : "—"}</h2><p>{planState !== "ready" ? (locale === "nl" ? "Je toegang controleren…" : "Checking your access…") : currentPlan !== "Free" ? dashboardCopy.premiumActive : dashboardCopy.freeActive}</p><Link className="button button-small" href={planState === "ready" && currentPlan === "Free" ? "/#pricing" : "/account"}>{planState === "ready" && currentPlan === "Free" ? dashboardCopy.viewPlans : dashboardCopy.manageAccount} <span>↗</span></Link></section>
      </details>
      <details id="dc-schools"><summary>{nl?"Rijschool en partners":"Driving school & partnerships"}</summary><PartnershipPanel/><SchoolLearningPanel/></details>
    </div>
  </div>;
}
