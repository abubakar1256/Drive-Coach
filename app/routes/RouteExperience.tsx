"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getFullRouteBySlug, routeToCentre, type ApiRoute } from "../../lib/api";
import type { Centre } from "../../lib/data";
import { useLiveNavigation } from "./LiveNavigation";
import MapboxRouteMap from "./MapboxRouteMap";
import PracticeControls from "./PracticeControls";
import RouteCoach from "./RouteCoach";
import RouteTrialAccess from "./RouteTrialAccess";

import { useCurrentLocale } from "../../lib/useLocale";
import { routeNavigationLinks } from "../../lib/route-utils";
import { usePlanAccess } from "../PlanAccess";
import "./guided-route.css";
import type { RouteStep } from "../../lib/route-progression";
import { practiceLocation } from "../../lib/practice-location";
import { localizeText } from "../../lib/localizeContent";

type Props = { centre: Centre; routeId?: string; routeSlug: string; initialDriving?: ApiRoute["driving"]; routeLabel: string; sourceLabel?: string | null; nextRoute: RouteStep | null };

export default function RouteExperience({ centre, routeId, routeSlug, initialDriving, routeLabel: rawRouteLabel, sourceLabel, nextRoute }: Props) {
  const [hasVoiceAccess, setHasVoiceAccess] = useState(false);
  const [driving, setDriving] = useState(initialDriving);
  const locale = useCurrentLocale();
  const nl = locale === "nl";
  const routeLabel = localizeText(rawRouteLabel, locale);
  const [activeCentre, setActiveCentre] = useState(centre);
  const [accessMode, setAccessMode] = useState<"preview" | "full">("preview");
  const [livePosition, setLivePosition] = useState<[number, number] | null>(null);
  const [liveTrack, setLiveTrack] = useState<[number, number][]>([]);
  const [tracking, setTracking] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const { plan, state, subscription } = usePlanAccess();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    setActiveCentre(centre);
    setDriving(initialDriving);
    setAccessMode("preview");
    setHasVoiceAccess(false);
    const sync = () => {
      clearTimeout(expiryTimer);
      const request = ++generation;
      // A changed login must never keep the previous user's paid route visible.
      setActiveCentre(centre); setDriving(initialDriving); setAccessMode("preview"); setHasVoiceAccess(false); resetPracticeTrack();
      setChecking(true);
      if (!sessionStorage.getItem("routepilot.accessToken")) {
        setChecking(false);
        setActiveCentre(centre); setDriving(initialDriving); setAccessMode("preview"); setHasVoiceAccess(false);
        return;
      }
      void getFullRouteBySlug(routeSlug).then((route) => {
      if (cancelled || request !== generation) return;
      setChecking(false);
      if (!route || route.slug !== routeSlug || route.centre.slug !== centre.slug) { setActiveCentre(centre); setDriving(initialDriving); setAccessMode("preview"); setHasVoiceAccess(false); return; }
      if (route.access?.expiresAt && Date.parse(route.access.expiresAt) <= Date.now()) return;
      setActiveCentre(routeToCentre(route, centre));
      setDriving(route.driving);
      setAccessMode("full");
      setHasVoiceAccess(Boolean(route.access?.premium));
      if (route.access?.expiresAt) expiryTimer = setTimeout(sync, Math.min(2147483647, Date.parse(route.access.expiresAt) - Date.now() + 20));
      }).catch(() => { if (!cancelled && request === generation) setChecking(false); });
    };
    sync();
    window.addEventListener("routepilot-auth-change", sync);
    return () => { cancelled = true; generation++; clearTimeout(expiryTimer); window.removeEventListener("routepilot-auth-change", sync); };
  }, [centre, routeSlug, initialDriving, checkAttempt]);

  const navigationLinks = useMemo(() => accessMode === "full" && driving?.valid
    ? routeNavigationLinks(activeCentre.routeCoordinates.map(([longitude, latitude]) => ({ longitude, latitude })))
    : null, [accessMode, driving?.valid, activeCentre.routeCoordinates]);
  const hasMapboxToken = Boolean(process.env.NEXT_PUBLIC_MAPBOX_TOKEN);
  const guidance = useLiveNavigation(activeCentre.roadGeometry,false,navigationLinks);
  function handlePositionUpdate(position: GeolocationPosition, recording: boolean) {
    const location = practiceLocation(position, activeCentre.roadGeometry ?? []);
    if (!location.reliable) return;
    const coordinate = location.coordinate;
    setLivePosition(coordinate);
    if (!recording) return;
    setLiveTrack((current) => current.length > 0 && current[current.length - 1][0] === coordinate[0] && current[current.length - 1][1] === coordinate[1] ? current : [...current, coordinate]);
  }
  function resetPracticeTrack() {
    guidance.changeSession(null);
    setLivePosition(null);
    setLiveTrack([]);
    setTracking(false);
  }

  const retry = <button className="guide-text" onClick={() => window.dispatchEvent(new Event("routepilot-auth-change"))}>
    {nl ? "Opnieuw controleren" : "Check access again"} ↻
  </button>;
  const instructions = nl
    ? ["Start je oefenrit bij het startpunt", "Volg de route", "Parkeer en bekijk je rit"]
    : ["Start practice at the meeting point", "Follow the route", "Park and review your drive"];

  return <div className="guided-route">
    <header className="guide-heading">
      <h1>{routeLabel} <span>· {centre.name}</span></h1>
      <div className="guide-stats">
        {driving?.valid && <>
          <span><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>{Math.ceil(driving.durationSec! / 60)} min</span>
          <span><svg viewBox="0 0 24 24"><path d="M8 3 4 21M16 3l4 18M12 5v3m0 4v3m0 4v2"/></svg>{(driving.distanceM! / 1000).toFixed(1)} km</span>
        </>}
      </div>
    </header>
    {driving?.valid && Boolean(driving.durationWarnings?.length) && <p className="navigation-duration-note" role="status">{nl
      ? "De geschatte rijtijd valt buiten de geplande 23–27 minuten."
      : "Estimated drive time is outside the 23–27 minute target."}</p>}
    {accessMode === "preview" ? <div className="guide-preview">
      <div className="guide-intro">
        <h2>{nl ? "Je rit in drie stappen" : "Your drive in three steps"}</h2>
        <ol>{instructions.map((item, i) => <li key={item}><span>{i + 1}</span>{item}</li>)}</ol>
        <svg aria-hidden="true" viewBox="0 0 200 320" fill="none">
          <path d="M202 4C4 128 210 147 134 224L38 321" stroke="currentColor" strokeWidth="34"/>
          <path d="M202 4C4 128 210 147 134 224L38 321" stroke="white" strokeWidth="2" strokeDasharray="10 9"/>
        </svg>
      </div>
      <div className="guide-access">
        {checking || state === "loading" ? <p role="status">{nl ? "Toegang controleren…" : "Checking route access…"}</p>
          : state === "error" ? <><p>{nl ? "Toegang niet bevestigd." : "We couldn’t confirm your access."}</p>{retry}</>
          : plan === "Free" ? <>
            <RouteTrialAccess routeId={routeId} routeSlug={routeSlug} />
            {subscription?.trial?.active && subscription.trial.routeId === routeId && retry}
          </> : <>
            <h2>{nl ? "Routetoegang" : "Route access"}</h2>
            <p>{nl ? "Controleer je pakket en je gekozen centrum." : "Check your plan and selected centre."}</p>
            <Link href="/account#billing" className="button">{nl ? "Bekijk mijn pakket" : "View my plan"} ↗</Link>
            {retry}
          </>}
      </div>
    </div> : <div className="route-workspace guided-layout" data-chat-route={routeSlug}>
      <aside id="google-maps" className="guide-side">
      {accessMode === "full" && !navigationLinks && <div className="navigation-check-message" role="status">
        <p>{driving?.issues.some(issue => ["ROUTING_UNAVAILABLE", "ROUTING_NOT_CONFIGURED"].includes(issue))
          ? (nl ? "De kaartdienst kan deze route nu niet controleren. Probeer het opnieuw." : "The map service could not check this route right now. Please retry.")
          : (nl ? "Deze route heeft een nieuwe wegcontrole nodig voordat je kunt starten." : "This route needs a fresh road check before practice can start.")}</p>
        <button type="button" onClick={() => setCheckAttempt(attempt => attempt + 1)}>{nl ? "Route opnieuw controleren" : "Retry route check"}</button>
      </div>}
        {navigationLinks && <PracticeControls key={`${routeSlug}-${accessMode}-${hasVoiceAccess}`} onNavigation={guidance.changeSession} onFix={guidance.setFix} prepareVoice={guidance.prepareVoice} instructorSetup={guidance.instructorSetup} routeLabel={routeLabel} nextRoute={nextRoute} centreSlug={centre.slug} paidCentreAccess={hasVoiceAccess} routeId={routeId} routeSlug={routeSlug} navigationLinks={navigationLinks} practiceReady={accessMode === "full" && Boolean(driving?.valid)} onPositionUpdate={handlePositionUpdate} onTrackingChange={setTracking} onPracticeStart={resetPracticeTrack} coach={<RouteCoach key={`${routeSlug}-${accessMode}-${hasVoiceAccess}`} routeId={routeId} />} />}
      </aside>
      <div {...guidance.frameProps} className="route-detail-map navigation-frame" id="route-map">
        {guidance.panel}
        <div className="route-map-topbar">
          <strong>{nl ? "Routekaart" : "Route map"}</strong>
          {navigationLinks && <a href="#practice-controls">{nl ? "Naar de stappen" : "Go to steps"} ↑</a>}
        </div>
        {hasMapboxToken ? <MapboxRouteMap key={routeSlug} centre={activeCentre} livePosition={livePosition} liveTrack={liveTrack} tracking={tracking} navigating={guidance.active} detour={guidance.detour} bearing={guidance.bearing} /> : <div className="route-map route-map-tall"><p role="status">{nl ? "Kaart niet beschikbaar. " : "Map unavailable."}</p></div>}
        {guidance.footer}
      </div>
    </div>}
    <p className="guide-note">{sourceLabel ? localizeText(sourceLabel, locale).replace(/([^.!?])$/, "$1.") : (nl ? "Dit is een oefenroute." : "This is a practice route.")} {nl ? "Volg altijd de actuele verkeersborden." : "Always follow current road signs."}</p>
  </div>;
}
