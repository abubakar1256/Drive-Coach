"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getFullRouteBySlug, routeToCentre, type ApiRoute } from "../../lib/api";
import type { Centre } from "../../lib/data";
import MapboxRouteMap from "./MapboxRouteMap";
import PracticeControls from "./PracticeControls";
import RouteCoach from "./RouteCoach";
import RoutePointMedia from "./RoutePointMedia";
import RouteTrialAccess from "./RouteTrialAccess";

import { useSiteCopy, useCurrentLocale } from "../../lib/useLocale";
import { routeNavigationLinks } from "../../lib/route-utils";
import { usePlanAccess } from "../PlanAccess";
import "./guided-route.css";
import type { RouteStep } from "../../lib/route-progression";
import { practiceLocation } from "../../lib/practice-location";
import { localizeCentre, localizeText } from "../../lib/localizeContent";

type Props = { pointCount?: number; centre: Centre; routeId?: string; routeSlug: string; initialDriving?: ApiRoute["driving"]; routeLabel: string; sourceLabel?: string | null; nextRoute: RouteStep | null };

export default function RouteExperience({ pointCount, centre, routeId, routeSlug, initialDriving, routeLabel: rawRouteLabel, sourceLabel, nextRoute }: Props) {
  const [hasVoiceAccess, setHasVoiceAccess] = useState(false);
  const [driving, setDriving] = useState(initialDriving);
  const locale = useCurrentLocale();
  const nl = locale === "nl";
  const routeLabel = localizeText(rawRouteLabel, locale);
  const [activeCentre, setActiveCentre] = useState(centre);
  const [accessMode, setAccessMode] = useState<"preview" | "full">("preview");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [livePosition, setLivePosition] = useState<[number, number] | null>(null);
  const [liveTrack, setLiveTrack] = useState<[number, number][]>([]);
  const [tracking, setTracking] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const copy = useSiteCopy();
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
    setSelectedIndex(0);
    const sync = () => {
      clearTimeout(expiryTimer);
      const request = ++generation;
      // A changed login must never keep the previous user's paid route visible.
      setActiveCentre(centre); setDriving(initialDriving); setAccessMode("preview"); setHasVoiceAccess(false); setSelectedIndex(0); resetPracticeTrack();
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

  const displayCentre = useMemo(() => localizeCentre(activeCentre, locale), [activeCentre, locale]);
  const navigationLinks = useMemo(() => accessMode === "full" && driving?.valid
    ? routeNavigationLinks(activeCentre.routeCoordinates.map(([longitude, latitude]) => ({ longitude, latitude })))
    : null, [accessMode, driving?.valid, activeCentre.routeCoordinates]);
  const selectedPoint = displayCentre.routePoints[selectedIndex] ?? displayCentre.routePoints[0];
  const hasMapboxToken = Boolean(process.env.NEXT_PUBLIC_MAPBOX_TOKEN);
  function handlePositionUpdate(position: GeolocationPosition) {
    const location = practiceLocation(position, activeCentre.roadGeometry ?? []);
    if (!location.reliable) return;
    const coordinate = location.coordinate;
    setLivePosition(coordinate);
    setLiveTrack((current) => current.length > 0 && current[current.length - 1][0] === coordinate[0] && current[current.length - 1][1] === coordinate[1] ? current : [...current, coordinate]);
  }
  function resetPracticeTrack() {
    setLivePosition(null);
    setLiveTrack([]);
    setTracking(false);
  }

  const count = displayCentre.routePoints.length || pointCount;
  const retry = <button className="guide-text" onClick={() => window.dispatchEvent(new Event("routepilot-auth-change"))}>
    {nl ? "Opnieuw controleren" : "Check access again"} ↻
  </button>;
  const instructions = nl
    ? ["Ga naar het startpunt", "Bereid je rit voor", "Rijd de route", "Beoordeel je rit na het parkeren"]
    : ["Get to the start point", "Prepare for your drive", "Follow the route", "Park and review your drive"];

  return <div className="guided-route">
    <header className="guide-heading">
      <h1>{routeLabel} <span>· {centre.name}</span></h1>
      <div className="guide-stats">
        {driving?.valid && <>
          <span><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>{Math.ceil(driving.durationSec! / 60)} min</span>
          <span><svg viewBox="0 0 24 24"><path d="M8 3 4 21M16 3l4 18M12 5v3m0 4v3m0 4v2"/></svg>{(driving.distanceM! / 1000).toFixed(1)} km</span>
        </>}
        {!!count && <span><svg viewBox="0 0 24 24"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>{count} {nl ? "routepunten" : "route points"}</span>}
      </div>
    </header>
    {driving?.valid && Boolean(driving.durationWarnings?.length) && <p className="navigation-duration-note" role="status">{nl
      ? "De huidige rijtijd wijkt af van het doel van 23–27 minuten. De wegen zijn opnieuw gecontroleerd. Google Maps kan een andere rijtijd tonen."
      : "The current driving estimate is outside the 23–27 minute target. The roads have been rechecked. Google Maps may show a different driving time."}</p>}
    {accessMode === "preview" ? <div className="guide-preview">
      <div className="guide-intro">
        <h2>{nl ? "Je rit in vier stappen" : "Your drive in four steps"}</h2>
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
    </div> : <div className="route-workspace guided-layout" data-chat-route={routeSlug} data-chat-point={selectedPoint?.id}>
      <aside id="google-maps" className="guide-side">
      {accessMode === "full" && !navigationLinks && <div className="navigation-check-message" role="status">
        <p>{driving?.issues.some(issue => ["ROUTING_UNAVAILABLE", "ROUTING_NOT_CONFIGURED"].includes(issue))
          ? (nl ? "De kaartdienst kan deze route nu niet controleren. Probeer het opnieuw." : "The map service could not check this route right now. Please retry.")
          : (nl ? "Deze route heeft een nieuwe wegcontrole nodig voordat je kunt starten." : "This route needs a fresh road check before practice can start.")}</p>
        <button type="button" onClick={() => setCheckAttempt(attempt => attempt + 1)}>{nl ? "Route opnieuw controleren" : "Retry route check"}</button>
      </div>}
        {navigationLinks && <PracticeControls key={`${routeSlug}-${accessMode}-${hasVoiceAccess}`} onReviewPoint={setSelectedIndex} routeLabel={routeLabel} nextRoute={nextRoute} centreSlug={centre.slug} paidCentreAccess={hasVoiceAccess} routeId={routeId} routeSlug={routeSlug} navigationLinks={navigationLinks} practiceReady={accessMode === "full" && Boolean(driving?.valid)} onPositionUpdate={handlePositionUpdate} onTrackingChange={setTracking} onPracticeStart={resetPracticeTrack} coach={<RouteCoach key={`${routeSlug}-${accessMode}-${hasVoiceAccess}`} routeId={routeId} />} />}
      </aside>
      <div className="route-detail-map" id="route-map">
        <div className="route-map-topbar">
          <strong>{nl ? "Routekaart" : "Route map"}</strong>
          {navigationLinks && <a href="#practice-controls">{nl ? "Naar de stappen" : "Go to steps"} ↑</a>}
        </div>
        {hasMapboxToken ? <MapboxRouteMap key={routeSlug} centre={displayCentre} selectedIndex={selectedIndex} onSelect={setSelectedIndex} livePosition={livePosition} liveTrack={liveTrack} tracking={tracking} /> : <div className="route-map route-map-tall"><p role="status">{nl ? "Kaart niet beschikbaar. Geen rijroute weergegeven zonder kaartconfiguratie." : "Map unavailable. No driving route is displayed without map configuration."}</p></div>}
        {selectedPoint && <>
          <div className="guide-point">
            <button aria-label={nl ? "Vorig punt" : "Previous point"} disabled={!selectedIndex} onClick={() => setSelectedIndex(selectedIndex - 1)}>←</button>
            <div aria-live="polite">
              <small>{nl ? "Punt" : "Point"} {selectedIndex + 1} / {count}</small>
              <strong>{selectedPoint.title}</strong>
              <p>{selectedPoint.detail}</p>
            </div>
            <button aria-label={nl ? "Volgend punt" : "Next point"} disabled={selectedIndex + 1 >= displayCentre.routePoints.length} onClick={() => setSelectedIndex(selectedIndex + 1)}>→</button>
          </div>
          <RoutePointMedia point={selectedPoint} />
          <details className="guide-more">
            <summary>{copy.route.whatWatch} ({count})</summary>
            <div className="detail-point-list">{displayCentre.routePoints.map((point, index) =>
              <button className={index === selectedIndex ? "detail-point selected-point" : "detail-point"} key={point.number} onClick={event => {
                setSelectedIndex(index);
                event.currentTarget.closest("details")?.removeAttribute("open");
                document.getElementById("route-map")?.scrollIntoView();
              }} aria-pressed={index === selectedIndex}>
                <span className={point.tone + "-dot point-dot"} /><span>{point.number} · {point.title}</span>
              </button>)}</div>
          </details>
        </>}
      </div>
    </div>}
    <p className="guide-note">{sourceLabel ? localizeText(sourceLabel, locale).replace(/([^.!?])$/, "$1.") : (nl ? "Dit is een oefenroute." : "This is a practice route.")} {nl ? "Volg altijd de actuele verkeersborden." : "Always follow current road signs."}</p>
  </div>;
}
