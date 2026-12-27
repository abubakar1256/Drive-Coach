"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authFetch } from "../../lib/clientSession";
import { isLocale, type Locale } from "../../lib/i18n";
import { useSiteCopy } from "../../lib/useLocale";
import { confirmedRouteCompletion, type RouteStep } from "../../lib/route-progression";
import NextRoutePrompt from "./NextRoutePrompt";
import GpsConsentDialog from "./GpsConsentDialog";
import Link from "next/link";
import DrivePreparation from "./DrivePreparation";
import SessionSummary from "../practice/SmartReport";
import RouteReflection from "../practice/RouteReflection";
import GoogleMapsLinks from "./GoogleMapsLinks";
import type { routeNavigationLinks } from "../../lib/route-utils";
import { practiceLocation } from "../../lib/practice-location";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Props = {
  onNavigation?: (id: string | null) => void;
  prepareVoice?: () => void;
  instructorSetup?: React.ReactNode;
  onFix?: (position: GeolocationPosition) => boolean;
  coach?: React.ReactNode; routeLabel: string; nextRoute: RouteStep | null; centreSlug: string; paidCentreAccess: boolean; practiceReady?: boolean; routeId?: string; routeSlug: string; navigationLinks?: ReturnType<typeof routeNavigationLinks>; onPositionUpdate?: (position: GeolocationPosition, recording: boolean) => void; onTrackingChange?: (tracking: boolean) => void; onPracticeStart?: () => void };

export default function PracticeControls({ onNavigation, prepareVoice, instructorSetup, onFix, coach, routeLabel, nextRoute, centreSlug, paidCentreAccess, practiceReady = false, routeId, routeSlug, navigationLinks, onPositionUpdate, onTrackingChange, onPracticeStart }: Props) {
  const router = useRouter();
  const [routeCompleted, setRouteCompleted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [favorite, setFavorite] = useState(false); const [sessionId, setSessionId] = useState<string | null>(null); const [completedSession, setCompletedSession] = useState(false); const [reflected,setReflected] = useState(false); const [tracking, setTracking] = useState(false); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false); const [locale, setLocale] = useState<Locale>("en"); const watchRef = useRef<number | null>(null);
  const site = useSiteCopy();
  const routeCopy = site.route;
  const [consentMode, setConsentMode] = useState<"start" | "gps" | null>(null);
  const [gpsPending, setGpsPending] = useState(false);
  const watchGeneration = useRef(0);
  const [feedback, setFeedback] = useState<{ status: string; distanceFromRouteM: number | null; speedKph?: number | null } | null>(null);
  const [reportSession, setReportSession] = useState<string | null>(null);
  const [gpsSignal, setGpsSignal] = useState<"waiting" | "weak" | "good">("waiting");
  const sessionRevision = useRef(0);
  useEffect(() => {
    if (!practiceReady || !routeId || !window.sessionStorage.getItem("routepilot.accessToken") || new URLSearchParams(window.location.search).has("repeatSessionId")) return;
    let cancelled = false;
    const revision = sessionRevision.current;
    void authFetch(`${API}/me/practice-sessions`).then(async response => {
      if (!response.ok) return;
      const sessions = await response.json().catch(() => null);
      if (cancelled || revision !== sessionRevision.current || !Array.isArray(sessions)) return;
      const active = sessions.find(item => item.routeId === routeId && !item.completedAt && typeof item.id === "string" && item.recordingEligible === true);
      if (!active) return;
      setSessionId(active.id);
      setProgress(Math.max(0, Math.min(100, Number(active.completionPct) || 0)));
      const restoreLocale = window.localStorage.getItem("routepilot.locale") ?? locale;
      setMessage(restoreLocale === "nl" ? "Je actieve oefensessie is hersteld. GPS staat uit; schakel dit opnieuw in als je wilt opnemen." : "Your active practice session has been restored. GPS is off; enable it again if you want to record location.");
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [routeId, practiceReady]);
  useEffect(() => { if (sessionId) setReportSession(sessionId); }, [sessionId]);
  useEffect(() => { if (!tracking) setFeedback(null); }, [tracking]);

  useEffect(() => { const sync = () => { const stored = window.localStorage.getItem("routepilot.locale"); if (isLocale(stored)) setLocale(stored); }; sync(); window.addEventListener("routepilot-locale-change", sync); return () => window.removeEventListener("routepilot-locale-change", sync); }, []);
  useEffect(() => { const token = window.sessionStorage.getItem("routepilot.accessToken"); if (!token || !routeId) return; fetch(`${API}/me/favorites`, { headers: { Authorization: `Bearer ${token}` } }).then(async (response) => { if (!response.ok) return; const items = await response.json() as Array<{ routeId: string }>; setFavorite(items.some((item) => item.routeId === routeId)); }).catch(() => undefined); }, [routeId]);
  useEffect(() => () => { sessionRevision.current++; watchGeneration.current++; onNavigation?.(null); if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current); }, []);

  function requireRoute() { if (!routeId) { setMessage(routeCopy.previewNotConnected); return false; } if (!window.sessionStorage.getItem("routepilot.accessToken")) { router.push("/auth/login"); return false; } return true; }
  async function toggleFavorite() { if (!requireRoute()) return; setBusy(true); setMessage(""); const token = window.sessionStorage.getItem("routepilot.accessToken"); const response = await fetch(`${API}/me/favorites/${routeId}`, { method: favorite ? "DELETE" : "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null); setBusy(false); if (!response?.ok) { setMessage(routeCopy.updateSavedError); return; } setFavorite(!favorite); setMessage(!favorite ? routeCopy.savedRoute : routeCopy.removedRoute); }
  function requestPractice() { if (!requireRoute() || !practiceReady) return; setConsentMode("start"); }
  async function startPractice(enableGps: boolean) { if (!requireRoute()) return; const revision = ++sessionRevision.current; if (!practiceReady) { setMessage(locale === "nl" ? "Deze route moet eerst worden gecontroleerd (23–27 minuten rijtijd)." : "This route needs a driving check first (23–27 driving minutes)."); return; } setBusy(true); setMessage(""); const token = window.sessionStorage.getItem("routepilot.accessToken"); const repeatId=new URLSearchParams(window.location.search).get("repeatSessionId"); const endpoint=repeatId?`/practice-sessions/${encodeURIComponent(repeatId)}/repeat`:"/practice-sessions"; const response = await authFetch(`${API}${endpoint}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ routeId }) }).catch(() => null); const payload = await response?.json().catch(() => null); if (revision !== sessionRevision.current) return; setBusy(false); if (!response?.ok || !payload?.id) { setMessage(payload?.message ?? routeCopy.startError); return; } if(payload.routeId!==routeId){setMessage("Saved session belongs to a different route. Open its matching route page before practising.");return;} setRouteCompleted(false); onPracticeStart?.(); setSessionId(payload.id); setProgress(Math.max(0, Math.min(100, Number(payload.completionPct) || 0))); setCompletedSession(false); setReflected(false); if (enableGps) startTracking(payload.id); else setMessage(locale === "nl" ? "Oefening gestart zonder GPS. Er worden geen locatiepunten verzameld." : "Practice started without GPS. No location points are being collected."); }
  async function completePractice() { if (!sessionId) return; sessionRevision.current++; stopTracking(); setBusy(true); const token = window.sessionStorage.getItem("routepilot.accessToken"); const response = await authFetch(`${API}/practice-sessions/${sessionId}`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ complete: true }) }).catch(() => null); setBusy(false); if (!response?.ok) { setMessage(routeCopy.finishError); return; } const completion = await response.json().catch(() => null); setProgress(completion?.completionPct ?? progress); setCompletedSession(true); setReflected(false); setRouteCompleted(confirmedRouteCompletion(completion)); setMessage(confirmedRouteCompletion(completion) ? (locale === "nl" ? `${routeLabel} voltooid. Vul na het parkeren één reflectie in.` : `${routeLabel} completed. When parked, save one reflection for this drive.`) : (locale === "nl" ? "Oefening opgeslagen; de volledige route is nog niet gevolgd." : "Practice saved; the full route has not been followed yet.")); }
  function startTracking(activeSessionId = sessionId) {
    if (!activeSessionId || !navigator.geolocation) { setMessage(routeCopy.locationUnsupported); return; }
    if (watchRef.current !== null) return;
    const token = window.sessionStorage.getItem("routepilot.accessToken"); if (!token) return;
    const generation = ++watchGeneration.current;
    onNavigation?.(activeSessionId);
    setGpsSignal("waiting");
    setGpsPending(true); setMessage(locale === "nl" ? "Wachten op locatietoestemming en een GPS-signaal…" : "Waiting for location permission and a GPS signal…");
    const onPosition = (position: GeolocationPosition) => {
      if (generation !== watchGeneration.current) return;
      const recording = onFix?.(position) ?? true;
      const location = practiceLocation(position, []);
      if (!location.valid) { setMessage(locale === "nl" ? "Ongeldige GPS-positie. Wacht op een nieuw signaal." : "Invalid GPS position. Waiting for a new signal."); return; }
      setGpsPending(false); setTracking(true); onTrackingChange?.(location.reliable);
      setGpsSignal(location.reliable ? "good" : "weak");
      setMessage(location.reliable ? routeCopy.gpsEnabled : (locale === "nl" ? "Zwak of verouderd GPS-signaal. De route blijft in beeld; probeer buiten op je telefoon. Je kunt Google Maps hieronder openen." : "Weak or outdated GPS signal. The route stays in view; try outdoors on your phone. You can open Google Maps below."));
      if (location.reliable) onPositionUpdate?.(position,recording);
      if (!recording) return;
      const speedKph = position.coords.speed !== null && Number.isFinite(position.coords.speed) && position.coords.speed >= 0 && position.coords.speed * 3.6 <= 300 ? position.coords.speed * 3.6 : undefined;
      void authFetch(`${API}/practice-sessions/${activeSessionId}/track`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyM: position.coords.accuracy, speedKph, recordedAt: Number.isFinite(position.timestamp) ? new Date(position.timestamp).toISOString() : undefined }) }).then(async response => {
        if (generation !== watchGeneration.current) return;
        const update = await response.json().catch(() => null);
        if (generation !== watchGeneration.current) return;
        if ([401,403,404].includes(response.status)) {
          stopTracking();
          setMessage(locale === "nl" ? "Controleer je toegang tot deze oefenrit." : "Check your access to this drive.");
          return;
        }
        if (response.ok && update?.feedback) setFeedback({ ...update.feedback, speedKph: update.feedback.status !== "unavailable" && position.coords.accuracy <= 35 ? speedKph ?? null : null });
        if (response.ok && Number.isFinite(update?.completionPct)) setProgress(current => Math.max(current, Math.max(0, Math.min(100, update.completionPct))));
        else if (!response.ok) setMessage(locale === "nl" ? "Je positie is zichtbaar, maar de voortgang kon niet worden opgeslagen." : "Your position is visible, but progress could not be saved.");
      }).catch(() => { if (generation === watchGeneration.current) setMessage(locale === "nl" ? "Geen verbinding. Je laatste locatie-update is niet opgeslagen." : "Connection lost. Your last location update was not saved."); });
    };
    const onError = (error: GeolocationPositionError) => {
      if (generation !== watchGeneration.current) return;
      stopTracking();
      setMessage(error.code === 1 ? (locale === "nl" ? "Locatietoestemming geweigerd. Sta locatie toe voor Drive Coach in je browser en zet GPS hieronder aan." : "Location permission denied. Allow location for Drive Coach in browser settings, then enable GPS below.") : error.code === 2 ? (locale === "nl" ? "Je locatie is niet beschikbaar. Controleer de locatiediensten van je apparaat." : "Your location is unavailable. Check your device’s location services.") : error.code === 3 ? (locale === "nl" ? "GPS-verzoek verlopen. Probeer opnieuw wanneer je een beter signaal hebt." : "GPS request timed out. Retry when you have a better signal.") : routeCopy.locationUnsupported);
    };
    try { watchRef.current = navigator.geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }); } catch { stopTracking(); setMessage(routeCopy.locationUnsupported); }
  }
  function stopTracking() { onNavigation?.(null); watchGeneration.current++; if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current); watchRef.current = null; setGpsPending(false); setTracking(false); onTrackingChange?.(false); setMessage(locale === "nl" ? "GPS gestopt. Er worden geen nieuwe locatiepunten verzameld." : "GPS stopped. No new location points are being collected."); }
  function confirmGps() { prepareVoice?.(); const mode = consentMode; setConsentMode(null); if (mode === "start") void startPractice(true); else if (mode === "gps") startTracking(); }
  function withoutGps() { const mode = consentMode; setConsentMode(null); if (mode === "start") void startPractice(false); }
  const nl = locale === "nl";
  const step = completedSession ? 3 : sessionId ? 2 : 1;
  const titles = nl
    ? ["Ga naar het startpunt", "Volg je route", "Bekijk je rit"]
    : ["Get to the start point", "Follow your route", "Review your drive"];
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current === step || typeof document === "undefined") return;
    previousStep.current = step;
    document.getElementById("guide-title")?.focus({ preventScroll: true });
    document.getElementById("practice-controls")?.scrollIntoView({block: "nearest"});
  }, [step]);
  function restart() {
    setSessionId(null);
    setReportSession(null);
    setCompletedSession(false);
    setProgress(0);
    setMessage("");
    onPracticeStart?.();
  }

  return <div className="practice-controls guided-controls" id="practice-controls">
    <GpsConsentDialog instructorSetup={paidCentreAccess ? instructorSetup : null} open={consentMode !== null} routeLabel={routeLabel} starting={consentMode === "start"} onEnable={confirmGps} onWithoutGps={withoutGps} onClose={() => setConsentMode(null)} />
    <div className="guide-stage">
      <span>{nl ? `Stap ${step} van 3` : `Step ${step} of 3`}</span>
      <div aria-hidden="true">{titles.map((title, i) => <i key={title} className={i < step ? "filled" : ""} />)}</div>
    </div>
    <div className="guide-title-row">
      <h2 id="guide-title" tabIndex={-1} aria-label={`${nl ? "Stap" : "Step"} ${step} · ${titles[step - 1]}`}>{titles[step - 1]}</h2>
      {step === 2 && <span className={`gps-status-chip ${tracking ? (gpsSignal === "good" ? "is-live" : "is-weak") : ""}`}>{tracking ? (gpsSignal === "good" ? "GPS · Live" : (locale === "nl" ? "GPS · Zwak" : "GPS · Weak")) : gpsPending ? "GPS · …" : locale === "nl" ? "GPS · Uit" : "GPS · Off"}</span>}
    </div>
    {message && <p role="status" className="practice-message">{message}</p>}
    {step === 1 && <>
      <GoogleMapsLinks mode="start" links={navigationLinks ?? null} routeLabel={routeLabel} />
      <p>{nl ? "Kies live navigatie voor begeleiding naar het startpunt en tijdens de oefenrit." : "Choose live navigation for directions to the start and along the practice route."}</p>
      <button className="start-practice-button" onClick={requestPractice} disabled={busy || !practiceReady}>
        {nl ? "Start oefenrit · Live navigatie" : "Start practice · Live navigation"} <span aria-hidden="true">→</span>
      </button>
      <small>{nl ? "Kies GPS voor gesproken aanwijzingen zonder tussenstops en een reflectie na je rit." : "Choose GPS for voice directions without intermediate stops and a reflection after your drive."}</small>
      <div className="guide-options">
        <DrivePreparation active={false} feedback={null} paid={paidCentreAccess}>{coach}</DrivePreparation>
        <details className="guide-more" open={typeof window !== "undefined" && window.location?.hash === "#google-maps"}>
          <summary>{nl ? "Alleen navigatie, zonder sessie" : "Directions only, without recording"}</summary>
          <GoogleMapsLinks mode="drive" previewHelp links={navigationLinks ?? null} routeLabel={routeLabel} />
        </details>
      </div>
      <div className="guide-tools">
        <button className={`save-route-button ${favorite ? "is-saved" : ""}`} onClick={() => void toggleFavorite()} disabled={busy}><span>{favorite ? "♥" : "♡"}</span>{favorite ? routeCopy.saved : routeCopy.save}</button>
        <a href="#route-map">{nl ? "Bekijk de kaart" : "View route map"} ↓</a>
      </div>
    </>}
    {step === 2 && <>
      {(tracking || gpsPending) && <><a className="guide-text" href="#route-map">{nl ? "Naar live navigatie" : "View live navigation"} ↗</a>
        <small>{nl ? "Houd deze pagina open en je scherm aan. Volg de verkeersborden." : "Keep this page visible and your screen on. Follow road signs."}</small></>}
      <details className="guide-more" open={!tracking && !gpsPending}>
      <summary>{nl ? "Andere optie · Google Maps" : "Alternative · Google Maps"}</summary>
      <p>{nl ? "Open Google Maps en kies Start als die optie verschijnt." : "Open Google Maps and tap Start when available."}</p>
      <GoogleMapsLinks mode="drive" previewHelp links={navigationLinks ?? null} routeLabel={routeLabel} />
      <small>{nl ? "Google Maps kiest zelf de wegen. Browser-GPS kan pauzeren in een andere app." : "Google Maps may change the route. Browser GPS may pause in another app."}</small>
      </details>
    </>}
    {step >= 2 && <div className="practice-progress-panel">
      <div><span>{nl ? "Routevoortgang" : "Route progress"}</span><strong>{progress}%</strong></div>
      <progress max={100} value={progress} aria-label={nl ? "Routevoortgang" : "Route progress"} />
      <p>{nl ? "GPS meet je voortgang, niet je rijvaardigheid." : "GPS measures route progress, not driving skill."}</p>
    </div>}
    {step === 2 && tracking && <DrivePreparation active feedback={feedback} paid={paidCentreAccess} />}
    {sessionId && !completedSession && <button className={`gps-button ${tracking ? "is-tracking" : ""}`} disabled={busy} onClick={() => tracking || gpsPending ? stopTracking() : setConsentMode("gps")}>{gpsPending ? (locale === "nl" ? "GPS-verzoek annuleren" : "Cancel GPS request") : tracking ? routeCopy.stopGps : routeCopy.enableGps} <span>⌖</span></button>}
    {step === 2 && <>
      <small>{nl ? "Parkeer veilig voordat je stopt." : "Park safely before ending practice."}</small>
      <button id="practice-end" className="start-practice-button is-active" onClick={() => void completePractice()} disabled={busy}>{locale === "nl" ? "Oefenrit stoppen" : "End practice"} <span>□</span></button>
    </>}
    {step === 3 && <>
      {sessionId && <SessionSummary key={sessionId} id={sessionId} revision={Number(reflected)} />}
      {routeCompleted && sessionId && <RouteReflection key={sessionId} sessionId={sessionId} centreSlug={centreSlug} onSaved={()=>setReflected(true)} />}
      {(reportSession || sessionId) && <Link className="drive-report-link" href={`/practice/${reportSession ?? sessionId}`}>{nl ? "Bekijk ritverslag en checklist" : "View after-drive report & checklist"} ↗</Link>}
      {routeCompleted && reflected && <NextRoutePrompt routeLabel={routeLabel} nextRoute={nextRoute} centreSlug={centreSlug} paidCentreAccess={paidCentreAccess} completed={routeCompleted} />}
      <button className="guide-text" disabled={busy} onClick={restart}>↻ {nl ? "Opnieuw oefenen" : "Practise again"}</button>
    </>}
  </div>;
}
