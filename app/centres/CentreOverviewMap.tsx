"use client";

import { useEffect, useRef, useState } from "react";
import { useCurrentLocale } from "../../lib/useLocale";
import "./centre-overview.css";

type Props = {
  name: string;
  city: string;
  coordinates: [number, number] | null;
};

export default function CentreOverviewMap({ name, city, coordinates }: Props) {
  const nl = useCurrentLocale() === "nl";
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  const [longitude, latitude] = coordinates ?? [];
  const place = city === name ? name : name + ", " + city;
  const query = coordinates ? [latitude, longitude].join(",") : place + ", Belgium";
  const href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);

  useEffect(() => {
    const target = container.current;
    if (!target || !token || longitude == null || latitude == null || failed) return;
    let disposed = false;
    let map: import("mapbox-gl").Map | undefined;
    let loaded = false;
    const fail = () => { if (!disposed && !loaded) setFailed(true); };
    const timer = window.setTimeout(fail, 15000);
    void import("mapbox-gl").then(({ default: mapbox }) => {
      if (disposed) return;
      map = new mapbox.Map({
        accessToken: token,
        container: target,
        style: "mapbox://styles/mapbox/streets-v12",
        center: [longitude, latitude],
        zoom: 12.5,
        scrollZoom: false,
        cooperativeGestures: true,
      });
      map.once("load", () => {
        loaded = true;
        window.clearTimeout(timer);
      });
      map.on("error", event => {
        // Individual tile errors need not take down a working area map.
        if (!("sourceId" in event) && !("tile" in event)) fail();
      });
      map.addControl(new mapbox.NavigationControl({ showCompass: false }), "top-right");
    }).catch(fail);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      map?.remove();
    };
  }, [longitude, latitude, token, failed]);

  return <section className="centre-detail-map centre-area" aria-label={nl ? "Omgeving van " + name : name + " area map"}>
    <div className="map-panel-label">
      <span><i /> {nl ? "OMGEVING" : "CENTRE AREA"}</span>
      <strong>{place}</strong>
    </div>
    {coordinates && token && !failed && <div className="centre-area-canvas" ref={container} />}
    <div className="centre-area-footer">
      <span>{nl ? "Open je route voor het exacte startpunt." : "Open your route for the practice start."}</span>
      <a href={href} target="_blank" rel="noopener noreferrer">{nl ? "Bekijk in Google Maps" : "View in Google Maps"} ↗</a>
    </div>
  </section>;
}
