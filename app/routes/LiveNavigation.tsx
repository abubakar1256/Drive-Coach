"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "../../lib/clientSession";
import { createNavigator, matchesRoad, type Direction, type Guidance } from "../../lib/live-navigation";
import { useCurrentLocale } from "../../lib/useLocale";
import "./live-navigation.css";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Coordinate = [number,number];

function speak(text: string, nl: boolean, failed: () => void) {
  try {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return failed();
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = nl ? "nl-BE" : "en-GB";
    const voices = synth.getVoices();
    const voice = voices.find(v => v.lang === utterance.lang) ?? voices.find(v => v.lang.startsWith(nl ? "nl" : "en"));
    if (voice) utterance.voice = voice;
    utterance.onerror = event => {
      if (!["canceled","interrupted"].includes(event.error)) failed();
    };
    synth.speak(utterance);
  } catch { failed(); }
}

// Both session types supply the existing consented GPS stream. No second
// geolocation watch, external GPS upload or Directions calls per sample.
export function useLiveNavigation(road: Coordinate[] | undefined, privateDrive = false) {
  const nl = useCurrentLocale() === "nl";
  const [session, setSession] = useState<string | null>(null);
  const [fix, setFix] = useState<GeolocationPosition | null>(null);
  const [voice, setVoice] = useState(true);
  const [voiceError, setVoiceError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [run, setRun] = useState(0);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(true);
  const [direction, setDirection] = useState<Direction>();
  const [engine, setEngine] = useState<ReturnType<typeof createNavigator>>();
  const banner = useRef<HTMLDivElement>(null);
  const speakNow = useCallback((text: string) => {
    if (!document.hidden) speak(text,nl,() => setVoiceError(true));
  },[nl]);
  // Called synchronously by the GPS consent button to enable mobile speech.
  function prepareVoice() {
    if (!voice) return;
    setVoiceError(false);
    speakNow(nl ? "Gesproken begeleiding aan. Wacht op GPS." : "Voice on. Waiting for GPS.");
  }
  const changeSession = useCallback((id: string | null) => {
    setSession(id);
    if (id) { setRun(n => n+1); setError(false); }
    setFix(null);
    setDirection(undefined);
    setEngine(undefined);
    if (!id && banner.current) window.speechSynthesis?.cancel();
  },[]);
  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    setError(false);
    setEngine(undefined);
    setDirection(undefined);
    const path = privateDrive ? "me/preparation/hometown-sessions" : "practice-sessions";
    void authFetch(`${API}/${path}/${encodeURIComponent(session)}/navigation?language=${nl ? "nl":"en"}`, {
      method: privateDrive ? "POST" : "GET", signal: abort.signal, cache: "no-store",
    }).then(async response => {
      if (!response.ok) throw Error();
      const plan: Guidance = await response.json();
      if (!road || !matchesRoad(plan,road,nl ? "nl":"en")) throw Error();
      if (!abort.signal.aborted) setEngine(createNavigator(plan));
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
        setFix(null);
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
    if (!engine || !fix || !visible || document.hidden) return;
    const { latitude, longitude, accuracy, heading, speed } = fix.coords;
    const next = engine.update({coordinate:[longitude,latitude], timestamp:fix.timestamp, accuracy,
      heading: heading !== null && Number.isFinite(heading) && (speed ?? 0) > 2 ? heading : null});
    function display(d: Direction) {
      setDirection(d);
      if (voice && d.speech) speakNow(d.speech);
    }
    display(next);
    if (next.state === "finish" || next.state === "weak") return;
    const timer = setTimeout(() => display(engine.weak()), Math.max(0,fix.timestamp + 8100 - Date.now()));
    return () => clearTimeout(timer);
  },[engine,fix,visible,voice,speakNow]);

  const changeVoice = () => {
    window.speechSynthesis?.cancel();
    const enable = !voice || voiceError;
    setVoice(enable);
    setVoiceError(false);
    if (enable) speakNow(nl ? "Gesproken begeleiding aan." : "Voice guidance on.");
  };
  const waiting = !engine ? (nl ? "Route controleren…" : "Checking directions…") : (nl ? "Wachten op GPS…" : "Waiting for GPS…");
  const unavailable = nl ? "Geen passende aanwijzingen. Controleer de route voor vertrek." : "Matching directions unavailable. Check your route before driving.";
  const icon = direction?.state === "finish" ? "✓" : direction?.state !== "drive" ? "⌖" : direction.type === "arrive" ? "⚑" :
    /roundabout|rotary/.test(direction.type ?? "") ? "↺" : direction.modifier?.includes("left") ? "↰" : direction.modifier?.includes("right") ? "↱" : "↑";
  const distance = direction?.distance;
  const panel = session && <div ref={banner} className="live-guidance" data-warning={error || ["off","weak"].includes(direction?.state ?? "")}>
    <div className="live-guidance-top">
      <span>Mapbox · {nl ? "Live navigatie" : "Live navigation"}</span>
      {error ? <button type="button" onClick={()=>setRetry(n=>n+1)}>{nl?"Opnieuw":"Retry"}</button> :
        <button type="button" aria-pressed={voice && !voiceError} onClick={changeVoice}>
          {voiceError ? (nl ? "Stem opnieuw proberen" : "Retry voice") : voice ? (nl ? "Stem aan" : "Voice on") : (nl ? "Stem uit" : "Voice off")}
        </button>}
    </div>
    <div className="live-guidance-turn" aria-live="off">
      <span aria-hidden="true">{icon}</span>
      <div>{distance !== undefined && <b>{distance >= 1000 ? (distance/1000).toFixed(1)+" km" : distance+" m"}</b>}
        <strong>{error ? unavailable : direction?.instruction ?? waiting}</strong></div>
    </div>
    {voiceError && <small role="status">{nl ? "Geen audio. Volg de visuele aanwijzingen." : "Audio unavailable. Visual guidance only."}</small>}
    {direction?.state === "finish" && <a href={privateDrive ? "#private-end" : "#practice-end"}>{nl ? "Naar einde oefenrit" : "Go to end practice"} ↓</a>}
  </div>;
  return { changeSession, prepareVoice, setFix, panel, bearing: direction?.bearing, active: Boolean(engine && session && visible && direction?.state === "drive") };
}
