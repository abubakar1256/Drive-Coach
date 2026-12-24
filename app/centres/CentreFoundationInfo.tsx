"use client";

import { useEffect, useState } from "react";
import { useCurrentLocale } from "../../lib/useLocale";

type Source = { name: string; url: string; centreUrl: string; address: string };
const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

export default function CentreFoundationInfo({ slug }: { slug: string }) {
  const nl = useCurrentLocale() === "nl";
  const [requested, setRequested] = useState(false);
  const [source, setSource] = useState<Source | null>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    setError(false);
    setSource(undefined);
    fetch(`${API}/exam-centres/${encodeURIComponent(slug)}/route-foundation`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const result = await response.json();
        if (!controller.signal.aborted) setSource(result.source ?? null);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [requested, slug, retry]);

  return <details className="centre-fold" onToggle={e => { if (e.currentTarget.open) setRequested(true); }}>
    <summary>{nl ? "Officiële bronnen" : "Official sources"}</summary>
    {error ? <p role="status">{nl ? "Bronnen tijdelijk niet beschikbaar." : "Sources temporarily unavailable."} <button type="button" onClick={() => setRetry(n => n + 1)}>{nl ? "Opnieuw proberen" : "Retry"}</button></p>
      : source === undefined ? <p role="status">{nl ? "Bronnen laden…" : "Loading sources…"}</p>
      : source ? <p><strong>{source.name}</strong> · {source.address}<br />
        <a href={source.centreUrl} target="_blank" rel="noreferrer">{nl ? "Examencentrum" : "Centre information"} ↗</a>
        {" · "}<a href={source.url} target="_blank" rel="noreferrer">{nl ? "Doorgangspunten (pdf)" : "Passage points (PDF)"} ↗</a>
      </p> : <p>{nl ? "Nog geen lijst met doorgangspunten geverifieerd voor dit centrum." : "No passage list has been verified for this centre yet."}</p>}
    <p>{nl ? "Kaartgegevens" : "Map data"} · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors · ODbL</a> · <a href="https://www.vlaanderen.be/digitaal-vlaanderen/onze-diensten-en-platformen/wegenregister" target="_blank" rel="noreferrer">Wegenregister · Digitaal Vlaanderen</a></p>
  </details>;
}
