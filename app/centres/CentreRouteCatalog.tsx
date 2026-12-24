"use client";

import Link from "next/link";
import CentreFoundationInfo from "./CentreFoundationInfo";
import RouteEPanel from "./RouteEPanel";
import { useEffect, useState } from "react";
import type { ApiCentre } from "../../lib/api";
import { authFetch } from "../../lib/clientSession";
import { useCurrentLocale, useSiteCopy } from "../../lib/useLocale";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

export default function CentreRouteCatalog({ initialCentre }: { initialCentre: ApiCentre }) {
  const [accessible, setAccessible] = useState<ApiCentre | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const locale = useCurrentLocale();
  const nl = locale === "nl";
  const copy = useSiteCopy().route;

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    async function sync() {
      const current = ++generation;
      clearTimeout(expiryTimer);
      setAccessible(null); setError(false);
      if (!sessionStorage.getItem("routepilot.accessToken")) { setChecking(false); return; }
      setChecking(true);
      try {
        const response = await authFetch(`${API}/exam-centres/${encodeURIComponent(initialCentre.slug)}/access`);
        if (!response.ok) throw new Error("Access check failed");
        const data = await response.json() as ApiCentre;
        if (!cancelled && generation === current) {
          const expiresAt = data.access?.premium ? data.access.expiresAt : data.access?.trial?.expiresAt;
          if (expiresAt && Date.parse(expiresAt) <= Date.now() && (data.access?.premium || data.access?.trial?.active)) return;
          setAccessible(data);
          if (expiresAt && Date.parse(expiresAt) > Date.now()) expiryTimer = setTimeout(sync, Math.min(2147483647, Date.parse(expiresAt) - Date.now() + 20));
        }
      } catch { if (!cancelled && generation === current) setError(true); }
      finally { if (!cancelled && generation === current) setChecking(false); }
    }
    void sync();
    window.addEventListener("routepilot-auth-change", sync);
    window.addEventListener("focus", sync);
    return () => { cancelled = true; generation++; clearTimeout(expiryTimer); window.removeEventListener("routepilot-auth-change", sync); window.removeEventListener("focus", sync); };
  }, [initialCentre.slug, retry]);

  const centre = accessible ?? initialCentre;
  const paid = Boolean(accessible?.access?.premium);
  const routes = centre.routes;
  const info = paid ? accessible?.premiumInfo : null;

  useEffect(() => {
    function openTips() {
      if (window.location.hash !== "#premium-centre-heading") return;
      const tips = document.getElementById("premium-centre-heading");
      if (tips instanceof HTMLDetailsElement) tips.open = true;
    }
    openTips();
    window.addEventListener("hashchange", openTips);
    return () => window.removeEventListener("hashchange", openTips);
  }, []);

  function routeRow(route: ApiCentre["routes"][number], index: number) {
    const unlocked = Boolean(accessible && route.canAccess);
    const label = index < 4 ? route.label ?? `Route ${"ABCD"[index]}` : `Extra ${index - 3}`;
    const action = unlocked ? (nl ? "Start met oefenen" : "Start practice")
      : route.canStartTrial ? (nl ? "Probeer 24 uur" : "Try for 24 hours")
      : (nl ? "Bekijk toegang" : "View access");

    return <li key={route.slug} className="centre-run">
      <strong>{label}</strong>
      <span>{route.durationMin ? `${route.durationMin} min` : "—"}</span>
      {route.needsReview ? <span className="centre-unavailable">{nl ? "In controle" : "Under review"}</span>
        : checking || error ? <span className="centre-unavailable">{checking ? "…" : (nl ? "Onbekend" : "Unavailable")}</span>
        : <Link className={unlocked ? "centre-start" : "centre-access"} href={`/routes/${route.slug}`} aria-label={`${action} · ${label}`}>
            {action} <span aria-hidden="true">→</span>
          </Link>}
    </li>;
  }

  return <>
    <section className="centre-runs" aria-labelledby="centre-runs-title">
      <h2 id="centre-runs-title">{nl ? "Oefenroutes" : "Practice routes"}</h2>
      {error && <p role="alert">{nl ? "Toegang controleren mislukt." : "Could not check access."} <button type="button" onClick={() => setRetry(n => n + 1)}>{nl ? "Opnieuw proberen" : "Retry"}</button></p>}
      {!routes.length ? <p role="status">{copy.routePreparing}</p> : <>
        <div className="centre-run centre-columns" aria-hidden="true">
          <span>Route</span><span>{nl ? "Duur" : "Duration"}</span><span>{nl ? "Actie" : "Action"}</span>
        </div>
        <ul aria-busy={checking}>{routes.slice(0, 4).map(routeRow)}</ul>
        {routes.length >= 4
          ? <RouteEPanel slug={centre.slug} paid={paid} checking={checking || error} accessError={error} />
          : <p id="route-e">{nl ? "Route E is hier nog niet beschikbaar." : "Route E is not yet available here."}</p>}
        {routes.length > 4 && <details className="centre-fold">
          <summary>{nl ? "Meer oefenroutes" : "More practice routes"} ({routes.length - 4})</summary>
          <ul>{routes.slice(4).map((route, i) => routeRow(route, i + 4))}</ul>
        </details>}
      </>}
    </section>
    <div className="centre-notes">
      <details className="centre-fold" id="premium-centre-heading">
        <summary>{nl ? "Voorbereidingstips" : "Preparation tips"}</summary>
        {info ? <ul className="centre-tips">{info.sections.map(section =>
          <li key={section.key}><strong>{section.title[locale]}</strong> {section.text[locale]}</li>
        )}</ul> : <p>{checking || error ? (nl ? "Toegang wordt gecontroleerd." : "Checking access…")
          : paid ? (nl ? "Nog geen tips beschikbaar." : "No tips available yet.")
          : <Link href="/#pricing">{nl ? "Kies Basic of Premium voor voorbereidingstips" : "Choose Basic or Premium for preparation tips"} →</Link>}</p>}
      </details>
      <CentreFoundationInfo slug={centre.slug} />
      <p className="centre-notice">{nl ? "Dit zijn oefenroutes. Je examenroute kan afwijken." : "These are practice routes. Your actual exam route may vary."}</p>
    </div>
  </>;
}
