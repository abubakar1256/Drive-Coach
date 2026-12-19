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
import PointReflection from "../practice/PointReflection";
import GoogleMapsLinks from "./GoogleMapsLinks";
import type { routeNavigationLinks } from "../../lib/route-utils";
import { practiceLocation } from "../../lib/practice-location";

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
const ui = {
  en: { heading: "How did your practice drive go?", intro: "Choose what best matches your drive.", step: "Step", of: "of", next: "Next", back: "Back", skip: "Skip", save: "Save reflection", saving: "Saving…", difficultyHeading: "What did you find difficult?", chooseMultiple: "You can choose multiple options.", noProblems: "No problems", instructorHeading: "Did you receive feedback from your instructor or supervisor?", feedbackAbout: "What was the feedback about?", extraNote: "Extra note from your instructor (optional)", notePlaceholder: "Write an optional note…", saved: "Reflection saved. Your next approved route will focus on the areas you flagged.", skipped: "Reflection skipped. You can add feedback after another practice drive.", reflectionIntro: "Your answers help Drive Coach tailor your next practice route.", yes: "Yes", no: "No", detailsFor: "What did you find difficult with", instructorCategories: "Choose the feedback categories." },
  nl: { heading: "Hoe ging je oefenrit?", intro: "Kies wat het beste bij je rit past.", step: "Scherm", of: "van", next: "Volgende", back: "Terug", skip: "Overslaan", save: "Reflectie opslaan", saving: "Opslaan…", difficultyHeading: "Waar had je tijdens deze rit moeite mee?", chooseMultiple: "Je kunt meerdere opties kiezen.", noProblems: "Geen problemen", instructorHeading: "Heb je feedback gekregen van je instructeur of begeleider?", feedbackAbout: "Waar ging de feedback over?", extraNote: "Extra opmerking van je instructeur (optioneel)", notePlaceholder: "Schrijf een optionele opmerking…", saved: "Reflectie opgeslagen. Drive Coach stemt je volgende route af op je aandachtspunten.", skipped: "Reflectie overgeslagen. Je kunt na een volgende oefenrit feedback toevoegen.", reflectionIntro: "Met je antwoorden kan Drive Coach je volgende oefenroute beter afstemmen.", yes: "Ja", no: "Nee", detailsFor: "Wat vond je moeilijk bij", instructorCategories: "Kies de feedbackcategorieën." },
} as const;

type Props = { coach?: React.ReactNode; onReviewPoint?:(index:number)=>void; routeLabel: string; nextRoute: RouteStep | null; centreSlug: string; paidCentreAccess: boolean; practiceReady?: boolean; routeId?: string; routeSlug: string; navigationLinks?: ReturnType<typeof routeNavigationLinks>; onPositionUpdate?: (position: GeolocationPosition) => void; onTrackingChange?: (tracking: boolean) => void; onPracticeStart?: () => void };

export default function PracticeControls({ coach, onReviewPoint, routeLabel, nextRoute, centreSlug, paidCentreAccess, practiceReady = false, routeId, routeSlug, navigationLinks, onPositionUpdate, onTrackingChange, onPracticeStart }: Props) {
  const router = useRouter();
  const [routeCompleted, setRouteCompleted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [favorite, setFavorite] = useState(false); const [sessionId, setSessionId] = useState<string | null>(null); const [completedSession, setCompletedSession] = useState(false); const [reflectionStep, setReflectionStep] = useState(1); const [reflection, setReflection] = useState<Reflection>(emptyReflection); const [tracking, setTracking] = useState(false); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false); const [locale, setLocale] = useState<Locale>("en"); const watchRef = useRef<number | null>(null);
  const copy = ui[locale];
  const site = useSiteCopy();
  const routeCopy = site.route;
  const [consentMode, setConsentMode] = useState<"start" | "gps" | null>(null);
  const [gpsPending, setGpsPending] = useState(false);
  const watchGeneration = useRef(0);
  const [feedback, setFeedback] = useState<{ status: string; distanceFromRouteM: number | null; speedKph?: number | null } | null>(null);
  const [reportSession, setReportSession] = useState<string | null>(null);
  const [gpsSignal, setGpsSignal] = useState<"waiting" | "weak" | "good">("waiting");
  const [arrived, setArrived] = useState(false);
  const [reviewing, setReviewing] = useState(false);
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
  useEffect(() => () => { watchGeneration.current++; if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current); }, []);

  function requireRoute() { if (!routeId) { setMessage(routeCopy.previewNotConnected); return false; } if (!window.sessionStorage.getItem("routepilot.accessToken")) { router.push("/auth/login"); return false; } return true; }
  async function toggleFavorite() { if (!requireRoute()) return; setBusy(true); setMessage(""); const token = window.sessionStorage.getItem("routepilot.accessToken"); const response = await fetch(`${API}/me/favorites/${routeId}`, { method: favorite ? "DELETE" : "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null); setBusy(false); if (!response?.ok) { setMessage(routeCopy.updateSavedError); return; } setFavorite(!favorite); setMessage(!favorite ? routeCopy.savedRoute : routeCopy.removedRoute); }
  function requestPractice() { if (!requireRoute() || !practiceReady) return; setConsentMode("start"); }
  async function startPractice(enableGps: boolean) { if (!requireRoute()) return; sessionRevision.current++; if (!practiceReady) { setMessage(locale === "nl" ? "Deze route moet eerst worden gecontroleerd (23–27 minuten rijtijd)." : "This route needs a driving check first (23–27 driving minutes)."); return; } setBusy(true); setMessage(""); const token = window.sessionStorage.getItem("routepilot.accessToken"); const repeatId=new URLSearchParams(window.location.search).get("repeatSessionId"); const endpoint=repeatId?`/practice-sessions/${encodeURIComponent(repeatId)}/repeat`:"/practice-sessions"; const response = await authFetch(`${API}${endpoint}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ routeId }) }).catch(() => null); const payload = await response?.json().catch(() => null); setBusy(false); if (!response?.ok || !payload?.id) { setMessage(payload?.message ?? routeCopy.startError); return; } if(payload.routeId!==routeId){setMessage("Saved session belongs to a different route. Open its matching route page before practising.");return;} setRouteCompleted(false); onPracticeStart?.(); setSessionId(payload.id); setProgress(Math.max(0, Math.min(100, Number(payload.completionPct) || 0))); setCompletedSession(false); setReflectionStep(1); setReflection(emptyReflection); if (enableGps) startTracking(payload.id); else setMessage(locale === "nl" ? "Oefening gestart zonder GPS. Er worden geen locatiepunten verzameld." : "Practice started without GPS. No location points are being collected."); }
  async function completePractice() { if (!sessionId) return; sessionRevision.current++; stopTracking(); setBusy(true); const token = window.sessionStorage.getItem("routepilot.accessToken"); const response = await authFetch(`${API}/practice-sessions/${sessionId}`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ complete: true }) }).catch(() => null); setBusy(false); if (!response?.ok) { setMessage(routeCopy.finishError); return; } const completion = await response.json().catch(() => null); setProgress(completion?.completionPct ?? progress); setCompletedSession(true); setReviewing(true); setReflectionStep(1); setReflection(emptyReflection); setRouteCompleted(confirmedRouteCompletion(completion)); setMessage(confirmedRouteCompletion(completion) ? (locale === "nl" ? `${routeLabel} voltooid. Bekijk de volgende route hieronder.` : `${routeLabel} completed. Review each point while parked, then continue to the next route.`) : (locale === "nl" ? "Oefening opgeslagen; de volledige route is nog niet gevolgd." : "Practice saved; the full route has not been followed yet.")); }
  async function saveReflection() { if (!sessionId) return; setBusy(true); setMessage(""); const token = window.sessionStorage.getItem("routepilot.accessToken"); const categoriesSelected = new Set(reflection.difficultyCategories); const detailsText = JSON.stringify(reflection.difficultyDetails).toLowerCase(); const low = (selected: boolean) => selected ? 2 : undefined; const response = await authFetch(`${API}/practice-sessions/${sessionId}/reflection`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ overallFeeling: reflection.overallFeeling || undefined, difficultyCategories: reflection.difficultyCategories, difficultyDetails: reflection.difficultyDetails, instructorFeedback: reflection.instructorFeedback, instructorCategories: reflection.instructorCategories, instructorNotes: reflection.instructorNotes || undefined, speedCompliance: low(categoriesSelected.has("speed")), rightOfWayConfidence: low(categoriesSelected.has("priority")), roundaboutConfidence: low(categoriesSelected.has("roundabouts")), laneChangeConfidence: low(categoriesSelected.has("lanes")), flaggedSpeeding: detailsText.includes("too_fast"), missedRightOfWay: categoriesSelected.has("priority") }) }).catch(() => null); const payload = await response?.json().catch(() => null); setBusy(false); if (!response?.ok) { setMessage(payload?.message ?? (locale === "nl" ? "Je reflectie kon niet worden opgeslagen." : "Could not save your reflection.")); return; } setSessionId(null); setCompletedSession(false); setReflection(emptyReflection); setReflectionStep(1); setMessage(copy.saved); }
  function skipReflection() { setSessionId(null); setCompletedSession(false); setReflection(emptyReflection); setReflectionStep(1); setMessage(copy.skipped); }
  function startTracking(activeSessionId = sessionId) {
    if (!activeSessionId || !navigator.geolocation) { setMessage(routeCopy.locationUnsupported); return; }
    if (watchRef.current !== null) return;
    const token = window.sessionStorage.getItem("routepilot.accessToken"); if (!token) return;
    const generation = ++watchGeneration.current;
    setGpsSignal("waiting");
    setGpsPending(true); setMessage(locale === "nl" ? "Wachten op locatietoestemming en een GPS-signaal…" : "Waiting for location permission and a GPS signal…");
    const onPosition = (position: GeolocationPosition) => {
      if (generation !== watchGeneration.current) return;
      const location = practiceLocation(position, []);
      if (!location.valid) { setMessage(locale === "nl" ? "Ongeldige GPS-positie. Wacht op een nieuw signaal." : "Invalid GPS position. Waiting for a new signal."); return; }
      setGpsPending(false); setTracking(true); onTrackingChange?.(location.reliable);
      setGpsSignal(location.reliable ? "good" : "weak");
      setMessage(location.reliable ? routeCopy.gpsEnabled : (locale === "nl" ? "Zwak of verouderd GPS-signaal. De route blijft in beeld; probeer buiten op je telefoon. Je kunt Google Maps hieronder openen." : "Weak or outdated GPS signal. The route stays in view; try outdoors on your phone. You can open Google Maps below."));
      if (location.reliable) onPositionUpdate?.(position);
      const speedKph = position.coords.speed !== null && Number.isFinite(position.coords.speed) && position.coords.speed >= 0 && position.coords.speed * 3.6 <= 300 ? position.coords.speed * 3.6 : undefined;
      void authFetch(`${API}/practice-sessions/${activeSessionId}/track`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyM: position.coords.accuracy, speedKph, recordedAt: Number.isFinite(position.timestamp) ? new Date(position.timestamp).toISOString() : undefined }) }).then(async response => {
        if (generation !== watchGeneration.current) return;
        const update = await response.json().catch(() => null);
        if (response.ok && update?.feedback) setFeedback({ ...update.feedback, speedKph: update.feedback.status !== "unavailable" && position.coords.accuracy <= 35 ? speedKph ?? null : null });
        if (response.ok && Number.isFinite(update?.completionPct)) setProgress(current => Math.max(current, Math.max(0, Math.min(100, update.completionPct))));
        else if (!response.ok) setMessage(locale === "nl" ? "Je positie is zichtbaar, maar de voortgang kon niet worden opgeslagen." : "Your position is visible, but progress could not be saved.");
      }).catch(() => { if (generation === watchGeneration.current) setMessage(locale === "nl" ? "Geen verbinding. Je laatste locatie-update is niet opgeslagen." : "Connection lost. Your last location update was not saved."); });
    };
    const onError = (error: GeolocationPositionError) => {
      if (generation !== watchGeneration.current) return;
      stopTracking();
      setMessage(error.code === 1 ? (locale === "nl" ? "Locatietoestemming geweigerd. Sta locatie toe in je browserinstellingen en probeer opnieuw." : "Location permission denied. Allow location for this site in your browser settings, then retry.") : error.code === 2 ? (locale === "nl" ? "Je locatie is niet beschikbaar. Controleer de locatiediensten van je apparaat." : "Your location is unavailable. Check your device’s location services.") : error.code === 3 ? (locale === "nl" ? "GPS-verzoek verlopen. Probeer opnieuw wanneer je een beter signaal hebt." : "GPS request timed out. Retry when you have a better signal.") : routeCopy.locationUnsupported);
    };
    try { watchRef.current = navigator.geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }); } catch { stopTracking(); setMessage(routeCopy.locationUnsupported); }
  }
  function stopTracking() { watchGeneration.current++; if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current); watchRef.current = null; setGpsPending(false); setTracking(false); onTrackingChange?.(false); setMessage(locale === "nl" ? "GPS gestopt. Er worden geen nieuwe locatiepunten verzameld." : "GPS stopped. No new location points are being collected."); }
  function confirmGps() { const mode = consentMode; setConsentMode(null); if (mode === "start") void startPractice(true); else if (mode === "gps") startTracking(); }
  function withoutGps() { const mode = consentMode; setConsentMode(null); if (mode === "start") void startPractice(false); }
  function toggleCategory(id: string, target: "difficultyCategories" | "instructorCategories") { setReflection((current) => { const list = current[target].includes(id) ? current[target].filter((item) => item !== id) : [...current[target], id]; const details = target === "difficultyCategories" ? { ...current.difficultyDetails } : current.difficultyDetails; if (target === "difficultyCategories" && !list.includes(id)) delete details[id]; return { ...current, [target]: list, difficultyDetails: details }; }); }
  function toggleDetail(categoryId: string, detailId: string) { setReflection((current) => { const selected = current.difficultyDetails[categoryId] ?? []; const next = selected.includes(detailId) ? selected.filter((item) => item !== detailId) : [...selected, detailId]; return { ...current, difficultyDetails: { ...current.difficultyDetails, [categoryId]: next } }; }); }
  function label(item: Localized) { return item[locale]; }
  const selectedCategories = categories.filter((category) => reflection.difficultyCategories.includes(category.id));
  const stepTitle = reflectionStep === 1 ? copy.heading : reflectionStep === 2 ? copy.difficultyHeading : reflectionStep === 3 ? copy.detailsFor : copy.instructorHeading;
  const nl = locale === "nl";
  const step = completedSession || reviewing ? 4 : sessionId ? 3 : arrived ? 2 : 1;
  const labels = nl ? ["Start", "Voorbereiden", "Rijden", "Terugblik"] : ["Start", "Prepare", "Drive", "Review"];
  const titles = nl
    ? ["Ga naar het startpunt", "Bereid je rit voor", "Volg je route", "Bekijk je rit"]
    : ["Get to the start point", "Prepare to drive", "Follow your route", "Review your drive"];
  const previousStep = useRef(step);
  useEffect(() => {
    if (window.location?.hash === "#google-maps" || new URLSearchParams(window.location?.search).has("repeatSessionId")) setArrived(true);
  }, [routeSlug]);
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
    setReviewing(false);
    setArrived(false);
    setProgress(0);
    setMessage("");
    onPracticeStart?.();
    onReviewPoint?.(0);
  }

  return <div className="practice-controls guided-controls" id="practice-controls">
    <GpsConsentDialog open={consentMode !== null} routeLabel={routeLabel} starting={consentMode === "start"} onEnable={confirmGps} onWithoutGps={withoutGps} onClose={() => setConsentMode(null)} />
    <ol className="guide-steps" aria-label={nl ? "Stappen" : "Practice steps"}>
      {labels.map((label, i) => <li key={label} aria-current={i + 1 === step ? "step" : undefined} className={i + 1 < step ? "done" : ""}>
        <span>{i + 1 < step ? "✓" : i + 1}</span>{label}
      </li>)}
    </ol>
    <div className="guide-title-row">
      <h2 id="guide-title" tabIndex={-1}>{titles[step - 1]}</h2>
      {step === 3 && <span className={`gps-status-chip ${tracking ? (gpsSignal === "good" ? "is-live" : "is-weak") : ""}`}>{tracking ? (gpsSignal === "good" ? "GPS · Live" : (locale === "nl" ? "GPS · Zwak" : "GPS · Weak")) : gpsPending ? "GPS · …" : locale === "nl" ? "GPS · Uit" : "GPS · Off"}</span>}
    </div>
    {message && <p role="status" className="practice-message">{message}</p>}
    {step === 1 && <>
      <p>{nl ? "Kies een app om naar het vertrekpunt te rijden. Kom hier terug zodra je veilig geparkeerd staat." : "Choose an app to reach the starting point. Come back here once you’re safely parked."}</p>
      <GoogleMapsLinks mode="start" links={navigationLinks ?? null} routeLabel={routeLabel} />
      <button className="button button-full" onClick={() => setArrived(true)}>{nl ? "Ik ben bij het startpunt" : "I’m at the start"} →</button>
      <div className="guide-tools">
        <button className={`save-route-button ${favorite ? "is-saved" : ""}`} onClick={() => void toggleFavorite()} disabled={busy}><span>{favorite ? "♥" : "♡"}</span>{favorite ? routeCopy.saved : routeCopy.save}</button>
        <a href="#route-map">{nl ? "Bekijk de kaart" : "View route map"} ↓</a>
      </div>
    </>}
    {step === 2 && <>
      <button className="guide-text" onClick={() => setArrived(false)}>← {nl ? "Naar het startpunt" : "Directions to the start"}</button>
      <DrivePreparation active={false} feedback={null} paid={paidCentreAccess} />
      {coach && <details className="guide-more"><summary>{nl ? "Tips voor deze route" : "Route coaching tips"}</summary>{coach}</details>}
      <p>{nl ? "Start je sessie en kies of je GPS wilt gebruiken. Open daarna Google Maps voor navigatie." : "Start a session and choose whether to use GPS. Then open Google Maps for directions."}</p>
      <button className="start-practice-button" onClick={requestPractice} disabled={busy || !practiceReady}>{locale === "nl" ? "Start oefenrit op Drive Coach" : "Start practice on Drive Coach"} <span>↗</span></button>
      <details className="guide-more" open={typeof window !== "undefined" && window.location?.hash === "#google-maps"}>
        <summary>{nl ? "Alleen navigatie, zonder sessie" : "Directions only, without recording"}</summary>
        <GoogleMapsLinks mode="drive" links={navigationLinks ?? null} routeLabel={routeLabel} />
      </details>
    </>}
    {step === 3 && <>
      <p>{nl ? "Je sessie is gestart. Open Google Maps en kies Start zodra die optie beschikbaar is." : "Your session has started. Open Google Maps and tap Start when available."}</p>
      <GoogleMapsLinks mode="drive" links={navigationLinks ?? null} routeLabel={routeLabel} />
      <small>{nl ? "Google Maps kiest zelf de wegen. Browser-GPS kan pauzeren in een andere app." : "Google Maps chooses its own roads. Browser GPS may pause in another app."}</small>
      <details className="guide-more">
        <summary>{nl ? "Zie je alleen Voorbeeld?" : "Only seeing Preview?"}</summary>
        <p>{nl ? "Controleer of je bij het startpunt bent en of Google Maps je locatie mag gebruiken." : "Check that you’re at the starting point and that Google Maps can use your location."}</p>
      </details>
    </>}
    {step >= 3 && <div className="practice-progress-panel">
      <div><span>{nl ? "Opgeslagen routevoortgang" : "Recorded route progress"}</span><strong>{progress}%</strong></div>
      <progress max={100} value={progress} aria-label={nl ? "Routevoortgang" : "Route progress"} />
      <p>{nl ? "Alleen bevestigde GPS-voortgang telt. Dit is geen beoordeling van je rijvaardigheid." : "Only confirmed GPS progress counts. This does not measure driving skill."}</p>
    </div>}
    {step === 3 && tracking && <DrivePreparation active feedback={feedback} paid={paidCentreAccess} />}
    {sessionId && !completedSession && <button className={`gps-button ${tracking ? "is-tracking" : ""}`} disabled={busy} onClick={() => tracking || gpsPending ? stopTracking() : setConsentMode("gps")}>{gpsPending ? (locale === "nl" ? "GPS-verzoek annuleren" : "Cancel GPS request") : tracking ? routeCopy.stopGps : routeCopy.enableGps} <span>⌖</span></button>}
    {step === 3 && <>
      <small>{nl ? "Parkeer veilig voordat je de sessie stopt en je punten beoordeelt." : "Park safely before ending practice and reviewing your points."}</small>
      <button className="start-practice-button is-active" onClick={() => void completePractice()} disabled={busy}>{locale === "nl" ? "Oefenrit stoppen" : "End practice"} <span>□</span></button>
    </>}
    {(sessionId || reportSession) && !tracking && !gpsPending && !busy &&
      <PointReflection key={(sessionId??reportSession)+String(completedSession)} sessionId={(sessionId??reportSession)!} onSelect={onReviewPoint}/>}
    {step === 4 && <>
      {completedSession && <details className="guide-more">
        <summary>{nl ? "Extra reflectie over je rit" : "Optional session reflection"}</summary>
    <div className="reflection-form"><div className="reflection-heading"><strong>{stepTitle}</strong><small>{copy.reflectionIntro}</small></div><div className="reflection-progress"><span style={{ width: `${reflectionStep * 25}%` }} /><small>{copy.step} {reflectionStep} {copy.of} 4</small></div>
      {reflectionStep === 1 && <><p className="reflection-question-copy">{copy.intro}</p><div className="reflection-choice-grid">{feelings.map((feeling) => <button type="button" className={`reflection-choice ${reflection.overallFeeling === feeling.id ? "is-selected" : ""}`} key={feeling.id} onClick={() => setReflection((current) => ({ ...current, overallFeeling: feeling.id }))}><span>{feeling.emoji}</span><strong>{label(feeling.label)}</strong></button>)}</div><div className="reflection-footer"><button type="button" className="reflection-text-button" onClick={skipReflection}>{copy.skip}</button><button type="button" className="reflection-next-button" disabled={!reflection.overallFeeling} onClick={() => setReflectionStep(2)}>{copy.next} →</button></div></>}
      {reflectionStep === 2 && <><p className="reflection-question-copy">{copy.chooseMultiple}</p><div className="reflection-option-grid">{categories.map((category) => <button type="button" className={`reflection-option ${reflection.difficultyCategories.includes(category.id) ? "is-selected" : ""}`} key={category.id} onClick={() => toggleCategory(category.id, "difficultyCategories")}><span>{reflection.difficultyCategories.includes(category.id) ? "✓" : ""}</span>{label(category.label)}</button>)}</div><div className="reflection-footer"><button type="button" className="reflection-text-button" onClick={() => setReflectionStep(1)}>{copy.back}</button><button type="button" className="reflection-no-problems" onClick={() => { setReflection((current) => ({ ...current, difficultyCategories: [], difficultyDetails: {} })); setReflectionStep(4); }}>{copy.noProblems}</button><button type="button" className="reflection-next-button" onClick={() => setReflectionStep(reflection.difficultyCategories.length ? 3 : 4)}>{copy.next} →</button></div></>}
      {reflectionStep === 3 && <><p className="reflection-question-copy">{copy.chooseMultiple}</p><div className="reflection-detail-list">{selectedCategories.map((category) => <section className="reflection-detail-group" key={category.id}><h4>{copy.detailsFor} {label(category.label).toLowerCase()}?</h4><div className="reflection-option-grid">{category.details.map((detail) => <button type="button" className={`reflection-option ${reflection.difficultyDetails[category.id]?.includes(detail.id) ? "is-selected" : ""}`} key={detail.id} onClick={() => toggleDetail(category.id, detail.id)}><span>{reflection.difficultyDetails[category.id]?.includes(detail.id) ? "✓" : ""}</span>{label(detail.label)}</button>)}</div></section>)}</div><div className="reflection-footer"><button type="button" className="reflection-text-button" onClick={() => setReflectionStep(2)}>{copy.back}</button><button type="button" className="reflection-next-button" onClick={() => setReflectionStep(4)}>{copy.next} →</button></div></>}
      {reflectionStep === 4 && <><div className="reflection-question-block"><h4>{copy.instructorHeading}</h4><div className="reflection-choice-row"><button type="button" className={`reflection-choice-small ${reflection.instructorFeedback ? "is-selected" : ""}`} onClick={() => setReflection((current) => ({ ...current, instructorFeedback: true }))}>{copy.yes}</button><button type="button" className={`reflection-choice-small ${!reflection.instructorFeedback ? "is-selected" : ""}`} onClick={() => setReflection((current) => ({ ...current, instructorFeedback: false, instructorCategories: [] }))}>{copy.no}</button></div></div>{reflection.instructorFeedback && <div className="reflection-detail-group"><h4>{copy.feedbackAbout}</h4><p className="reflection-question-copy">{copy.instructorCategories}</p><div className="reflection-option-grid">{categories.map((category) => <button type="button" className={`reflection-option ${reflection.instructorCategories.includes(category.id) ? "is-selected" : ""}`} key={category.id} onClick={() => toggleCategory(category.id, "instructorCategories")}><span>{reflection.instructorCategories.includes(category.id) ? "✓" : ""}</span>{label(category.label)}</button>)}</div></div>}<label className="reflection-note-label">{copy.extraNote}<textarea maxLength={2000} placeholder={copy.notePlaceholder} value={reflection.instructorNotes} onChange={(event) => setReflection((current) => ({ ...current, instructorNotes: event.target.value }))} /></label><div className="reflection-footer"><button type="button" className="reflection-text-button" onClick={() => setReflectionStep(selectedCategories.length ? 3 : 2)}>{copy.back}</button><button type="button" className="reflection-next-button" onClick={() => void saveReflection()} disabled={busy}>{busy ? copy.saving : copy.save} ✓</button></div></>}
    </div>
      </details>}
      {reportSession && <Link className="drive-report-link" href={`/practice/${reportSession}`}>{nl ? "Bekijk ritverslag en checklist" : "View after-drive report & checklist"} ↗</Link>}
      <NextRoutePrompt routeLabel={routeLabel} nextRoute={nextRoute} centreSlug={centreSlug} paidCentreAccess={paidCentreAccess} completed={routeCompleted} />
      <button className="guide-text" disabled={busy} onClick={restart}>↻ {nl ? "Opnieuw oefenen" : "Practise again"}</button>
    </>}
  </div>;
}
