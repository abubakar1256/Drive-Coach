"use client";

import type { routeNavigationLinks } from "../../lib/route-utils";
import { useCurrentLocale } from "../../lib/useLocale";

type Props = { links: ReturnType<typeof routeNavigationLinks>; routeLabel?: string; mode?: "start" | "drive" | "both" };

export default function GoogleMapsLinks({ links, routeLabel, mode = "both" }: Props) {
  const nl = useCurrentLocale() === "nl";
  if (!links) return null;

  const start = <div className="route-navigation-actions route-start-actions">
      {links.googleStartUrl && <a className="google-maps-button google-start-button" href={links.googleStartUrl} referrerPolicy="no-referrer">
        {nl ? "Naar startpunt met Google Maps" : "Navigate to start in Google Maps"} ↗
      </a>}
      {links.wazeUrl && <a className="google-maps-button waze-start-button" href={links.wazeUrl} referrerPolicy="no-referrer">
        {nl ? "Naar startpunt met Waze" : "Navigate to start in Waze"} ↗
      </a>}
    </div>;
  const drive = <div className="route-navigation-actions">
      <a className="google-maps-button" href={links.googleUrl} referrerPolicy="no-referrer">
        {nl ? "Routebeschrijving in Google Maps" : "Get directions in Google Maps"} ↗
      </a>
    </div>;
  if (mode === "start") return start;
  if (mode === "drive") return drive;

  return <section className="google-maps-links route-navigation" aria-label={nl ? "Routenavigatie" : "Route navigation"}>
    <div className="route-navigation-heading">
      <div>
        <span className="small-label">{nl ? "ROUTENAVIGATIE" : "ROUTE NAVIGATION"}</span>
        <strong>{routeLabel ?? (nl ? "Je oefenroute" : "Your practice route")}</strong>
      </div>
    </div>
    <small>{nl ? "1 · Ga naar het startpunt" : "1 · Reach the start point"}</small>
    {start}
    <small>{nl ? "2 · Open de oefenroute wanneer je bij het startpunt bent" : "2 · At the start point, open the practice route"}</small>
    {drive}
    <small>{nl ? "Google Maps gebruikt je huidige locatie als die beschikbaar is. Staat het vertrekpunt leeg? Schakel locatie in of vul je vertrekadres in." : "Google Maps uses your current location when available. Starting point blank? Enable location or enter your starting address."}</small>
    <small>{nl
      ? "Google Maps berekent zelf de wegen tussen de geselecteerde punten. De volledige oefenroute staat op de Drive Coach-kaart."
      : "Google Maps calculates its own roads between the selected points. See the full practice route on the Drive Coach map."}</small>
  </section>;
}
