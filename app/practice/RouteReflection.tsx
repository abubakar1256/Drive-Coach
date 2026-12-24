"use client";

import Link from "next/link";
import {useEffect, useRef, useState} from "react";
import {authFetch} from "../../lib/clientSession";
import {useCurrentLocale} from "../../lib/useLocale";
import "./route-reflection.css";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Localized = { en: string; nl: string };
type Category = { id: string; label: Localized; details: Array<{ id: string; label: Localized }> };
type Reflection = { overallFeeling: string; difficultyCategories: string[]; difficultyDetails: Record<string, string[]>; instructorFeedback: boolean; instructorCategories: string[]; instructorNotes: string };

const feelings = [
  { id: "very_good", emoji: "😄", label: { en: "Very good", nl: "Heel goed" } },
  { id: "good", emoji: "🙂", label: { en: "Good", nl: "Goed" } },
  { id: "okay", emoji: "😐", label: { en: "Fair", nl: "Redelijk" } },
  { id: "difficult", emoji: "😕", label: { en: "Difficult", nl: "Moeilijk" } },
  { id: "very_difficult", emoji: "😣", label: { en: "Very difficult", nl: "Heel moeilijk" } },
];

const categories: Category[] = [
  { id: "speed", label: { en: "Speed", nl: "Snelheid" }, details: [{ id: "speed_limit_missed", label: { en: "Missed a speed limit", nl: "Snelheidslimiet gemist" } }, { id: "speed_limit_uncertain", label: { en: "Unsure about the speed limit", nl: "Onzeker over de snelheidslimiet" } }, { id: "too_fast", label: { en: "Drove too fast", nl: "Te snel gereden" } }, { id: "too_slow", label: { en: "Drove unnecessarily slowly", nl: "Onnodig traag gereden" } }, { id: "late_adjustment", label: { en: "Adjusted speed too late", nl: "Te laat snelheid aangepast" } }, { id: "bends_junctions", label: { en: "Speed at bends or junctions", nl: "Snelheid bij bochten of kruispunten" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "priority", label: { en: "Right of way", nl: "Voorrang" }, details: [{ id: "priority_uncertain", label: { en: "Unsure who had priority", nl: "Onzeker over voorrang" } }, { id: "priority_sign", label: { en: "Missed a priority sign", nl: "Voorrangsbord gemist" } }, { id: "stop_yield", label: { en: "Stop or give-way approach", nl: "Stoppen of voorrang verlenen" } }, { id: "timing", label: { en: "Timing at the junction", nl: "Timing bij het kruispunt" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "roundabouts", label: { en: "Roundabouts", nl: "Rotondes" }, details: [{ id: "wrong_lane", label: { en: "Choosing the correct lane", nl: "Juiste rijstrook kiezen" } }, { id: "late_lane_change", label: { en: "Changed lanes too late", nl: "Te laat van rijstrook gewisseld" } }, { id: "approach_speed", label: { en: "Speed on approach", nl: "Snelheid bij het naderen" } }, { id: "observation", label: { en: "Looking and observing", nl: "Kijken / observeren" } }, { id: "mirrors", label: { en: "Mirrors or blind spot", nl: "Spiegels of dode hoek" } }, { id: "priority", label: { en: "Unsure about right of way", nl: "Onzeker over voorrang" } }, { id: "exit_preparation", label: { en: "Preparing the exit", nl: "Uitrit voorbereiden" } }, { id: "cyclists_pedestrians", label: { en: "Cyclists or pedestrians", nl: "Fietsers of voetgangers" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "junctions", label: { en: "Junctions", nl: "Kruispunten" }, details: [{ id: "approach", label: { en: "Approach and positioning", nl: "Naderen en positioneren" } }, { id: "observation", label: { en: "Looking and observing", nl: "Kijken / observeren" } }, { id: "priority", label: { en: "Right of way", nl: "Voorrang" } }, { id: "lights", label: { en: "Traffic lights", nl: "Verkeerslichten" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "lanes", label: { en: "Lanes and lane choice", nl: "Rijstroken & rijstrookkeuze" }, details: [{ id: "lane_choice", label: { en: "Choosing the correct lane", nl: "Juiste rijstrook kiezen" } }, { id: "late_change", label: { en: "Changing lanes too late", nl: "Te laat van rijstrook gewisseld" } }, { id: "mirrors_blind_spot", label: { en: "Mirrors or blind spot", nl: "Spiegels of dode hoek" } }, { id: "signal", label: { en: "Signalling", nl: "Richting aangeven" } }, { id: "road_markings", label: { en: "Road markings", nl: "Wegmarkeringen" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "observation", label: { en: "Looking, mirrors and blind spot", nl: "Kijken, spiegels & dode hoek" }, details: [{ id: "mirrors", label: { en: "Mirror checks", nl: "Spiegels controleren" } }, { id: "blind_spot", label: { en: "Blind-spot checks", nl: "Dode hoek controleren" } }, { id: "look_ahead", label: { en: "Looking far enough ahead", nl: "Ver genoeg vooruit kijken" } }, { id: "cyclists", label: { en: "Spotting cyclists", nl: "Fietsers opmerken" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "signs", label: { en: "Traffic signs and lights", nl: "Verkeersborden & verkeerslichten" }, details: [{ id: "missed_sign", label: { en: "Missed a sign", nl: "Verkeersbord gemist" } }, { id: "uncertain_sign", label: { en: "Unsure about a sign", nl: "Onzeker over een verkeersbord" } }, { id: "traffic_lights", label: { en: "Traffic lights", nl: "Verkeerslichten" } }, { id: "road_markings", label: { en: "Road markings", nl: "Wegmarkeringen" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "vulnerable", label: { en: "Cyclists and pedestrians", nl: "Fietsers & voetgangers" }, details: [{ id: "cyclists", label: { en: "Cyclists", nl: "Fietsers" } }, { id: "pedestrians", label: { en: "Pedestrians", nl: "Voetgangers" } }, { id: "crossings", label: { en: "Crossings", nl: "Oversteekplaatsen" } }, { id: "safe_distance", label: { en: "Keeping safe distance", nl: "Veilige afstand houden" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "merging", label: { en: "Merging and overtaking", nl: "Invoegen & inhalen" }, details: [{ id: "safe_gap", label: { en: "Finding a safe gap", nl: "Veilige ruimte vinden" } }, { id: "mirrors", label: { en: "Mirrors or blind spot", nl: "Spiegels of dode hoek" } }, { id: "speed", label: { en: "Matching speed", nl: "Snelheid aanpassen" } }, { id: "position", label: { en: "Positioning", nl: "Positioneren" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "distance", label: { en: "Distance and anticipation", nl: "Afstand & anticiperen" }, details: [{ id: "following_distance", label: { en: "Following distance", nl: "Volgafstand" } }, { id: "side_distance", label: { en: "Side distance", nl: "Zijdelingse afstand" } }, { id: "anticipation", label: { en: "Anticipating traffic", nl: "Vooruitkijken en anticiperen" } }, { id: "braking", label: { en: "Braking in time", nl: "Op tijd remmen" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "control", label: { en: "Vehicle control", nl: "Voertuigbeheersing" }, details: [{ id: "braking", label: { en: "Smooth braking", nl: "Vlot remmen" } }, { id: "steering", label: { en: "Steering", nl: "Sturen" } }, { id: "clutch_gears", label: { en: "Clutch or gears", nl: "Koppeling of versnellingen" } }, { id: "starts_stops", label: { en: "Starting and stopping", nl: "Starten en stoppen" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "manoeuvres", label: { en: "Manoeuvres", nl: "Manoeuvres" }, details: [{ id: "parking", label: { en: "Parking", nl: "Parkeren" } }, { id: "reversing", label: { en: "Reversing", nl: "Achteruitrijden" } }, { id: "turning", label: { en: "Turning", nl: "Draaien" } }, { id: "observation", label: { en: "Observation", nl: "Observeren" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "navigation", label: { en: "Navigation / GPS", nl: "Navigatie / GPS" }, details: [{ id: "missed_instruction", label: { en: "Missed an instruction", nl: "Instructie gemist" } }, { id: "gps_confusion", label: { en: "Confusion using GPS", nl: "Onzekerheid met GPS" } }, { id: "route_choice", label: { en: "Route choice", nl: "Routekeuze" } }, { id: "signs", label: { en: "Following signs", nl: "Verkeersborden volgen" } }, { id: "other", label: { en: "Other", nl: "Anders" } }] },
  { id: "other", label: { en: "Other", nl: "Anders" }, details: [{ id: "other", label: { en: "Other", nl: "Anders" } }] },
];

const emptyReflection: Reflection = { overallFeeling: "", difficultyCategories: [], difficultyDetails: {}, instructorFeedback: false, instructorCategories: [], instructorNotes: "" };

type Props = {sessionId:string; centreSlug:string; onSaved?:()=>void};
type Series = {
  ownerId:string; series:string; reviewed:boolean; latestId:string|null;
  configured:boolean; pointCount:number; wait?:{remainingMs:number}|null;
  steps:{sessionId:string|null; reflected:boolean}[];
};

export default function RouteReflection({sessionId,centreSlug,onSaved}:Props) {
  const locale = useCurrentLocale();
  const nl = locale === "nl";
  const [reflection,setReflection] = useState<Reflection>(emptyReflection);
  const [parked,setParked] = useState(false);
  const [busy,setBusy] = useState(false);
  const [saved,setSaved] = useState(false);
  const [message,setMessage] = useState("");
  const [extraId,setExtraId] = useState("");
  const [series,setSeries] = useState<Series|null>(null);
  const [allowGeneration,setAllowGeneration] = useState(true);
  const epoch=useRef(0);
  const url=API+"/me/preparation/centres/"+encodeURIComponent(centreSlug)+"/route-e";
  const centreLink="/centres/"+encodeURIComponent(centreSlug)+"#route-e";
  useEffect(()=>{
    const n=++epoch.current;
    const invalidate=()=>{epoch.current++;setSeries(null);setExtraId("");};
    window.addEventListener("routepilot-auth-change",invalidate);
    void authFetch(url,{cache:"no-store"}).then(r=>r.ok?r.json():null).then(status=>{
      if(n===epoch.current) setSeries(status);
    }).catch(()=>{});
    return ()=>{epoch.current++;window.removeEventListener("routepilot-auth-change",invalidate);};
  },[url]);
  const finalReflection=series && !series.reviewed && series.steps.length>0 &&
    series.steps.some(s=>s.sessionId===sessionId&&!s.reflected) &&
    series.steps.filter(s=>!s.reflected).length===1;
  const canGenerate=finalReflection && series.configured && series.pointCount>=2 && !series.wait?.remainingMs;
  function toggleCategory(id: string, target: "difficultyCategories" | "instructorCategories") { setReflection((current) => { const list = current[target].includes(id) ? current[target].filter((item) => item !== id) : [...current[target], id]; const details = target === "difficultyCategories" ? { ...current.difficultyDetails } : current.difficultyDetails; if (target === "difficultyCategories" && !list.includes(id)) delete details[id]; return { ...current, [target]: list, difficultyDetails: details }; }); }
  function toggleDetail(categoryId: string, detailId: string) { setReflection((current) => { const selected = current.difficultyDetails[categoryId] ?? []; const next = selected.includes(detailId) ? selected.filter((item) => item !== detailId) : [...selected, detailId]; return { ...current, difficultyDetails: { ...current.difficultyDetails, [categoryId]: next } }; }); }
  function label(item: Localized) { return item[locale]; }
  const selectedCategories = categories.filter((category) => reflection.difficultyCategories.includes(category.id));

  async function saveReflection() {
    if (busy || saved || !parked || !reflection.overallFeeling) return;
    const n=epoch.current;
    setBusy(true);
    setMessage("");
    let stored=false;
    try {
      const categoriesSelected = new Set(reflection.difficultyCategories);
      const detailsText = JSON.stringify(reflection.difficultyDetails);
      const low = (selected:boolean) => selected ? 2 : undefined;
      const response = await authFetch(API+"/practice-sessions/"+encodeURIComponent(sessionId)+"/reflection", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          ...reflection, instructorFeedback:!!(reflection.instructorCategories.length||reflection.instructorNotes.trim()), instructorNotes:reflection.instructorNotes || undefined,
          speedCompliance:low(categoriesSelected.has("speed")), rightOfWayConfidence:low(categoriesSelected.has("priority")),
          roundaboutConfidence:low(categoriesSelected.has("roundabouts")),laneChangeConfidence:low(categoriesSelected.has("lanes")),
          flaggedSpeeding:detailsText.includes("too_fast"), missedRightOfWay:categoriesSelected.has("priority")
        })
      });
      if (!response.ok) throw Error();
      const result=await response.json();
      if(n!==epoch.current)return;
      stored=true;
      setSaved(true);
      if(!canGenerate || !allowGeneration || !series || result.alreadySaved) return;
      // Recheck the current fixed routes with the server before reserving any routing budget.
      const check=await authFetch(url,{cache:"no-store"});
      if(!check.ok)throw Error();
      const current:Series=await check.json();
      if(n!==epoch.current || current.ownerId!==series.ownerId || current.series!==series.series ||
        !current.reviewed || !current.configured || current.pointCount<2 || current.latestId || current.wait?.remainingMs) return;
      setMessage(nl?"Route E wordt gemaakt…":"Creating Route E…");
      const responseE=await authFetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ownerId:current.ownerId,series:current.series,requestKey:crypto.randomUUID(),parked,consent:true})});
      if(!responseE.ok)throw Error();
      const route=await responseE.json();
      if(n===epoch.current){setExtraId(route.id);setMessage("");}
    } catch {
      if(n===epoch.current)setMessage(stored
        ? (nl?"Route E is nog niet klaar. Probeer opnieuw via het centrum.":"Route E isn’t ready. Retry from the centre page.")
        : (nl?"Opslaan mislukt. Probeer opnieuw.":"Could not save your reflection. Please try again."));
    } finally {
      if(n===epoch.current){setBusy(false);if(stored)onSaved?.();}
    }
  }

  return <section id="route-reflection" className="reflection-form route-reflection">
    <strong>{nl?"Zelfreflectie":"Self-reflection"}</strong>
    {saved ? <>
      <p role="status">✓ {nl?"Reflectie opgeslagen.":"Reflection saved."} {message}</p>
      {extraId ? <Link className="button" href={"/hometown/"+encodeURIComponent(extraId)}>{nl?"Route E openen":"Open Route E"} →</Link>
        : !busy && <Link href={centreLink}>{nl?"Voortgang en Route E":"Progress and Route E"} →</Link>}
    </> : <>
      <label className="reflect-park"><input type="checkbox" disabled={busy} checked={parked} onChange={e=>setParked(e.target.checked)}/>
        {nl?"Ik sta veilig geparkeerd of rij niet.":"I’m safely parked or not driving."}</label>
      <fieldset disabled={!parked||busy}>
        <legend>{nl?"Hoe ging de hele rit?":"How did the whole drive go?"}</legend>
        <div className="reflection-choice-grid">{feelings.map((feeling) => <button type="button" className={`reflection-choice ${reflection.overallFeeling === feeling.id ? "is-selected" : ""}`} key={feeling.id} aria-pressed={reflection.overallFeeling===feeling.id} onClick={() => setReflection((current) => ({ ...current, overallFeeling: feeling.id }))}><span>{feeling.emoji}</span><strong>{label(feeling.label)}</strong></button>)}</div>
        <h4>{nl?"Wat was moeilijk? (optioneel)":"What was difficult? (optional)"}</h4>
        <div className="reflection-option-grid">{categories.map((category) => <button type="button" className={`reflection-option ${reflection.difficultyCategories.includes(category.id) ? "is-selected" : ""}`} key={category.id} aria-pressed={reflection.difficultyCategories.includes(category.id)} onClick={() => toggleCategory(category.id, "difficultyCategories")}><span>{reflection.difficultyCategories.includes(category.id) ? "✓" : ""}</span>{label(category.label)}</button>)}</div>
        {selectedCategories.length>0 && <details><summary>{nl?"Meer details":"Add details"}</summary>
          <div className="reflection-detail-list">{selectedCategories.map((category) => <section className="reflection-detail-group" key={category.id}><h4>{nl?"Meer over":"More about"} {label(category.label).toLowerCase()}?</h4><div className="reflection-option-grid">{category.details.map((detail) => <button type="button" className={`reflection-option ${reflection.difficultyDetails[category.id]?.includes(detail.id) ? "is-selected" : ""}`} key={detail.id} onClick={() => toggleDetail(category.id, detail.id)}><span>{reflection.difficultyDetails[category.id]?.includes(detail.id) ? "✓" : ""}</span>{label(detail.label)}</button>)}</div></section>)}</div>
        </details>}
        <details><summary>{nl?"Feedback van je begeleider":"Instructor feedback (optional)"}</summary>
          <div className="reflection-option-grid">{categories.map((category) => <button type="button" className={`reflection-option ${reflection.instructorCategories.includes(category.id) ? "is-selected" : ""}`} key={category.id} onClick={() => toggleCategory(category.id, "instructorCategories")}><span>{reflection.instructorCategories.includes(category.id) ? "✓" : ""}</span>{label(category.label)}</button>)}</div>
          <textarea maxLength={2000} placeholder={nl?"Opmerking":"Add a note"} value={reflection.instructorNotes} onChange={e=>setReflection({...reflection,instructorNotes:e.target.value})}/>
        </details>
        {canGenerate && <label className="reflect-park"><input type="checkbox" checked={allowGeneration} onChange={e=>setAllowGeneration(e.target.checked)}/>
          {nl?"Maak Route E met Mapbox na deze reflectie.":"Create Route E with Mapbox after this reflection."}</label>}
        <button type="button" className="button button-full" disabled={!reflection.overallFeeling||!parked||busy} onClick={()=>void saveReflection()}>
          {busy?(nl?"Opslaan…":"Saving…"):canGenerate&&allowGeneration?(nl?"Opslaan en Route E maken":"Save and create Route E"):(nl?"Reflectie opslaan":"Save reflection")}
        </button>
      </fieldset>
      {message&&<p role="alert">{message}</p>}
    </>}
  </section>;
}
