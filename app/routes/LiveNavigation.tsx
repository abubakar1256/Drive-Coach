"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "../../lib/clientSession";
import { atPracticeStart, createNavigator, matchesRoad, NoStartRouteError, type Direction, type Fix, type Guidance } from "../../lib/live-navigation";
import { useCurrentLocale } from "../../lib/useLocale";
import "./live-navigation.css";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Coordinate = [number,number];

function gpsSample(position: GeolocationPosition): Fix {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  return {coordinate:[longitude,latitude],timestamp:position.timestamp,accuracy,speed,
    heading:heading !== null && Number.isFinite(heading) && (speed ?? 0) > 2 ? heading : null};
}

function speak(text: string, nl: boolean, failed: () => void, reminder = false) {
  try {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return failed();
    const synth = window.speechSynthesis;
    if (reminder && (synth.speaking || synth.pending)) return;
    if (!reminder) synth.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = nl ? "nl-BE" : "en-GB";
    const voices = synth.getVoices();
    const voice = voices.find(v => v.lang === utterance.lang) ?? voices.find(v => v.lang.startsWith(nl ? "nl" : "en"));
    if (voice) utterance.voice = voice;
    utterance.onerror = event => {
      if (!["canceled","interrupted"].includes(event.error)) failed();
    };
    synth.speak(utterance);
    return utterance;
  } catch { failed(); }
}

// Both session types supply the existing consented GPS stream. No second
// watch. A confirmed deviation can request a short return route.
export function useLiveNavigation(road: Coordinate[] | undefined, privateDrive = false, startLinks?: {googleStartUrl:string|null; wazeUrl:string|null} | null) {
  const nl = useCurrentLocale() === "nl";
  const [session, setSession] = useState<string | null>(null);
  const [fix, setPosition] = useState<GeolocationPosition | null>(null);
  const [revision, refresh] = useState(0);
  const recording = useRef(false);
  // A single GPS watch drives both the marker and navigation. The approach
  // stays out of the practice history, track line and deviation report.
  function setFix(position: GeolocationPosition) {
    setPosition(position);
    if (!recording.current && road?.[0] && atPracticeStart(road[0],gpsSample(position),Date.now())) {
      recording.current = true;
    }
    return recording.current;
  }
  const [voice, setVoice] = useState(true);
  const [instructor,setInstructor] = useState(false);
  const activeTip = useRef<SpeechSynthesisUtterance | null>(null);
  function changeInstructor(enabled:boolean) {
    if (!enabled && activeTip.current) {
      activeTip.current=null;
      window.speechSynthesis?.cancel();
    }
    setInstructor(enabled);
  }
  const [voiceError, setVoiceError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [run, setRun] = useState(0);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(true);
  const [direction, setDirection] = useState<Direction>();
  const [engine, setEngine] = useState<ReturnType<typeof createNavigator>>();
  const banner = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [expanded,setExpanded] = useState(false);
  const opened = useRef(false);
  const isFull = Boolean(session && expanded);
  const collapse = useCallback(() => {
    if (document.fullscreenElement && document.fullscreenElement === frameRef.current) {
      void document.exitFullscreen().catch(()=>undefined);
    }
    setExpanded(false);
  },[]);
  function expand() {
    opened.current = true;
    setExpanded(true);
    // Immersive viewport mode also works in mobile browsers without the native API.
    const frame = frameRef.current;
    if (document.fullscreenEnabled && frame?.requestFullscreen) {
      void frame.requestFullscreen().catch(()=>undefined);
    }
  }
  useEffect(() => {
    if (!isFull) return;
    const frame = frameRef.current;
    if (!frame) return;
    const previous = document.activeElement;
    const oldOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const inert: HTMLElement[] = [];
    for (let node: HTMLElement | null = frame; node?.parentElement && node !== document.body; node = node.parentElement) {
      for (const other of Array.from(node.parentElement.children)) {
        if (other !== node && other instanceof HTMLElement && !other.inert && !["SCRIPT","STYLE","LINK"].includes(other.tagName)) {
          other.inert = true;
          inert.push(other);
        }
      }
    }
    frame.focus({preventScroll:true});
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") collapse(); };
    const changed = () => { if (!document.fullscreenElement) setExpanded(false); };
    document.addEventListener("keydown",key);
    document.addEventListener("fullscreenchange",changed);
    return () => {
      document.removeEventListener("keydown",key);
      document.removeEventListener("fullscreenchange",changed);
      document.documentElement.style.overflow = oldOverflow;
      inert.forEach(el => {el.inert=false;});
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  },[isFull,collapse]);
  useEffect(() => {
    if (!opened.current && session && direction?.state === "drive") {
      opened.current = true;
      setExpanded(true);
    }
  },[session,direction?.state]);
  const speakNow = useCallback((text: string) => {
    activeTip.current=null;
    if (!document.hidden) speak(text,nl,() => setVoiceError(true));
  },[nl]);
  // Called synchronously by the GPS consent button to enable mobile speech.
  function prepareVoice() {
    if (!voice) return;
    setVoiceError(false);
    speakNow(nl ? "Gesproken begeleiding aan. Wacht op GPS." : "Voice on. Waiting for GPS.");
  }
  const changeSession = useCallback((id: string | null) => {
    opened.current = false;
    collapse();
    setSession(id);
    if (id) { setRun(n => n+1); setError(false); }
    recording.current = false;
    setPosition(null);
    setDirection(undefined);
    setEngine(undefined);
    if (!id && banner.current) window.speechSynthesis?.cancel();
  },[collapse]);
  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    setError(false);
    setEngine(undefined);
    setDirection(undefined);
    const path = privateDrive ? "me/preparation/hometown-sessions" : "practice-sessions";
    const endpoint = `${API}/${path}/${encodeURIComponent(session)}`;
    const language = nl ? "nl" : "en";
    void authFetch(`${endpoint}/navigation?language=${language}`, {
      method: privateDrive ? "POST" : "GET", signal: abort.signal, cache: "no-store",
    }).then(async response => {
      if (!response.ok) throw Error();
      const plan: Guidance = await response.json();
      if (!road || !matchesRoad(plan,road,nl ? "nl":"en")) throw Error();
      if (abort.signal.aborted) return;
      if (plan.started || plan.progressM > 0) recording.current = true;
      setEngine(createNavigator({...plan,started:recording.current},async (sample,signal,destination) => {
        const [longitude,latitude] = sample.coordinate;
        const response = await authFetch(`${endpoint}/rejoin?language=${language}`, {
          method:"POST",signal,cache:"no-store",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({ destination,longitude,latitude,accuracyM:sample.accuracy,heading:sample.heading ?? undefined,
            recordedAt:new Date(sample.timestamp).toISOString() }),
        });
        if (destination === "start" && response.status === 422) throw new NoStartRouteError();
        if (!response.ok) throw Error("No return directions");
        return response.json();
      },()=>{if (!abort.signal.aborted) refresh(n=>n+1);}));
    }).catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => { abort.abort(); window.speechSynthesis?.cancel(); };
  },[session,run,nl,privateDrive,retry,road]);

  useEffect(() => {
    if (!session) return;
    const frame = requestAnimationFrame(() => banner.current?.scrollIntoView({block:"start"}));
    function visibility() {
      setVisible(!document.hidden);
      if (document.hidden) {
        window.speechSynthesis?.cancel();
        setPosition(null);
        setDirection(undefined);
      }
    }
    visibility();
    document.addEventListener("visibilitychange",visibility);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("visibilitychange",visibility); };
  },[session,run]);

  useEffect(() => {
    if (!session || !visible || !navigator.wakeLock) return;
    let released = false, lock: WakeLockSentinel | undefined;
    void navigator.wakeLock.request("screen").then(value => {
      if (released) void value.release(); else lock = value;
    }).catch(() => undefined);
    return () => { released = true; void lock?.release(); };
  },[session,visible]);

  useEffect(() => {
    if (!visible) engine?.cancel();
    return () => engine?.cancel();
  },[engine,visible]);

  useEffect(() => {
    if (!engine || !fix || !visible || document.hidden) return;
    const synth = window.speechSynthesis;
    const coachReady = instructor && voice && !voiceError && !synth?.speaking && !synth?.pending;
    const next = engine.update(gpsSample(fix),Date.now(),coachReady);
    function display(d: Direction) {
      setDirection(d);
      if (voice && d.speech) speakNow(d.speech);
      else if (coachReady && d.reminder && !document.hidden) {
        const utterance = speak(d.reminder,nl,()=>setVoiceError(true),true);
        if (utterance) {
          activeTip.current=utterance;
          utterance.onend=()=>{ if (activeTip.current===utterance) activeTip.current=null; };
        }
      }
    }
    display(next);
    if (next.state === "finish" || next.state === "weak") return;
    const timer = setTimeout(() => display(engine.weak()), Math.max(0,fix.timestamp + 8100 - Date.now()));
    return () => clearTimeout(timer);
  },[engine,fix,visible,voice,voiceError,instructor,nl,speakNow,revision]);

  function navigateToStart() {
    if (!engine || !fix || !visible || document.hidden) return;
    engine.navigateToStart(gpsSample(fix));
    refresh(n=>n+1);
  }

  const changeVoice = () => {
    activeTip.current=null;
    window.speechSynthesis?.cancel();
    const enable = !voice || voiceError;
    setVoice(enable);
    setVoiceError(false);
    if (enable) speakNow(nl ? "Gesproken begeleiding aan." : "Voice guidance on.");
  };
  const waiting = !engine ? (nl ? "Route controleren…" : "Checking directions…") : (nl ? "Wachten op GPS…" : "Waiting for GPS…");
  const unavailable = nl ? "Geen passende aanwijzingen. Controleer de route voor vertrek." : "Matching directions unavailable. Check your route before driving.";
  const icon = direction?.state === "finish" ? "✓" : direction?.state !== "drive" ? "⌖" : direction.type === "arrive" ? (direction.detour ? "↑" : "⚑") :
    /roundabout|rotary/.test(direction.type ?? "") ? "↺" : direction.modifier?.includes("left") ? "↰" : direction.modifier?.includes("right") ? "↱" : "↑";
  const distance = direction?.distance;
  const instructorSetup = <label className="navigation-instructor-setting">
    <input type="checkbox" checked={instructor} onChange={event=>changeInstructor(event.target.checked)} />
    <span><strong>{nl ? "Gesproken coachtips" : "Voice instructor"}</strong>
      <small>{nl ? "Korte tips onderweg, naast de routeaanwijzingen." : "Add short practice reminders between directions."}</small></span>
  </label>;
  const coachOn = instructor && voice && !voiceError;
  const panel = session && <div ref={banner} className="live-guidance" data-warning={error || ["off","weak"].includes(direction?.state ?? "")}>
    <div className="live-guidance-top">
      <span>{direction?.toStart ? (nl ? "Naar startpunt" : "To start point") : direction?.detour ? (nl ? "Terug naar de route" : "Rejoining route") : nl ? "Mapbox · Live navigatie" : "Mapbox · Live navigation"}</span>
      {error ? <button type="button" onClick={()=>setRetry(n=>n+1)}>{nl?"Opnieuw":"Retry"}</button> :
        <button type="button" aria-pressed={voice && !voiceError} onClick={changeVoice}>
          {voiceError ? (nl ? "Stem opnieuw proberen" : "Retry voice") : voice ? (nl ? "Stem aan" : "Voice on") : (nl ? "Stem uit" : "Voice off")}
        </button>}
      {engine?.hasInstructor && <button type="button" className="instructor-toggle"
        aria-pressed={coachOn} disabled={!voice || voiceError}
        onClick={()=>changeInstructor(!instructor)}>
        {nl ? (coachOn ? "Coach aan" : "Coach uit") : (coachOn ? "Coach on" : "Coach off")}
      </button>}
      <button type="button" className="guidance-expand" onClick={isFull ? collapse : expand} aria-expanded={isFull}
        aria-label={isFull ? (nl?"Volledig scherm sluiten":"Exit full screen") : (nl?"Volledig scherm":"Full screen")}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d={isFull ? "M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5" : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"}/>
        </svg>
        <span>{isFull ? (nl?"Sluiten":"Exit") : (nl?"Volledig scherm":"Full screen")}</span>
      </button>
    </div>
    <div className="live-guidance-turn" aria-live="off">
      <span aria-hidden="true">{icon}</span>
      <div>{distance !== undefined && <b>{distance >= 1000 ? (distance/1000).toFixed(1)+" km" : distance+" m"}</b>}
        <strong>{error ? unavailable : direction?.instruction ?? waiting}</strong></div>
    </div>
    {direction?.state === "start" && !direction.toStart && !error && <div className="guidance-start">
      <button type="button" onClick={navigateToStart}>
        {nl ? "Navigeer naar het startpunt" : "Navigate to Start Point"}
        <span aria-hidden="true"> →</span>
      </button>
      <small role="status">{direction.noStartRoute
        ? (nl ? "Mapbox kan vanaf je huidige locatie geen rijroute naar het startpunt berekenen." : "Mapbox can't find a driving route from your current location to the start point.")
        : direction.startError
        ? (nl ? "Geen route gevonden. Probeer het later opnieuw of gebruik Google Maps of Waze." : "Directions unavailable. Try again later or use Google Maps or Waze.")
        : (nl ? "Je oefenrit begint automatisch bij het startpunt." : "Practice starts automatically at the meeting point.")}</small>
      {direction.startError && startLinks && <div className="guidance-start-links">
        {startLinks.googleStartUrl && <a href={startLinks.googleStartUrl} referrerPolicy="no-referrer">Google Maps ↗</a>}
        {startLinks.wazeUrl && <a href={startLinks.wazeUrl} referrerPolicy="no-referrer">Waze ↗</a>}
      </div>}
    </div>}
    {voiceError && <small role="status">{nl ? "Geen audio. Volg de visuele aanwijzingen." : "Audio unavailable. Visual guidance only."}</small>}
    {direction?.state === "finish" && <a onClick={collapse} href={privateDrive ? "#private-end" : "#practice-end"}>{nl ? "Naar einde oefenrit" : "Go to end practice"} ↓</a>}
  </div>;
  const seconds = direction?.remainingSec;
  const metres = direction?.remainingM;
  const arrival = seconds === undefined ? "—" : new Date(Date.now()+seconds*1000).toLocaleTimeString(nl?"nl-BE":"en-GB",{hour:"2-digit",minute:"2-digit",hour12:false});
  function controls() {
    collapse();
    requestAnimationFrame(()=>document.getElementById(privateDrive?"private-end":"practice-end")?.scrollIntoView({block:"center"}));
  }
  const footer = session && <div className="navigation-stats">
    <div><strong>{seconds === undefined ? "—" : Math.ceil(seconds/60)+" min"}</strong><span>{nl?"Resterende tijd":"Est. time left"}</span></div>
    <div><strong>{metres === undefined ? "—" : metres < 1000 ? Math.round(metres)+" m" : (metres/1000).toFixed(1)+" km"}</strong><span>{direction?.toStart ? (nl?"Tot start":"To start") : nl?"Te gaan":"Distance left"}</span></div>
    <div><strong>{arrival}</strong><span>{nl?"Aankomst":"Arrival"}</span></div>
    {isFull && <button type="button" onClick={controls}>{nl?"Ritopties":"Drive controls"}</button>}
  </div>;
  const frameProps = {
    ref:frameRef, tabIndex:-1, "data-expanded":isFull, role:isFull?"dialog":undefined, "aria-modal":isFull || undefined,
    "aria-label":nl?"Routenavigatie":"Route navigation",
  };
  return { changeSession, prepareVoice, instructorSetup, setFix, panel, frameProps, footer, detour:direction?.detour, bearing: direction?.bearing, active: Boolean(engine && session && visible && direction?.state === "drive") };
}
