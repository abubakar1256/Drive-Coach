import { metres } from "../learning/practice-progress";
import type { Coordinate } from "./route-quality";

export type NavigationLanguage = "en" | "nl";
export type RouteNavigation = {
  language: NavigationLanguage;
  steps: Array<{ instruction: string; type: string; modifier: string; alongM: number; durationSec?: number;
    cues: Array<{ atM: number; text: string }> }>;
};

function plainText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 500 && !/[<>\u0000-\u001f]/.test(value);
}

// Bind each maneuver to the checked road line. A loop's final coordinate may
// also be its first, so simple nearest-point lookup would announce arrival at 0.
export function navigationInstructions(legs: unknown, geometry: Coordinate[], language: NavigationLanguage): RouteNavigation | undefined {
  if (!Array.isArray(legs) || legs.length !== 1 || geometry.length < 2) return;
  const raw = legs[0]?.steps;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 1000) return;
  const distances = [0];
  for (let i = 1; i < geometry.length; i++) distances.push(distances[i-1] + metres(geometry[i-1], geometry[i]));
  const steps: RouteNavigation["steps"] = [];
  let cursor = 0;
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i]?.maneuver, point = m?.location;
    const last = i === raw.length - 1;
    if (!plainText(m?.instruction) || !plainText(m.type) || !Array.isArray(point) || point.length !== 2 ||
        !point.every(Number.isFinite) || (m.type === "depart") !== (i === 0) || (m.type === "arrive") !== last) return;
    let nearest = last ? geometry.length - 1 : cursor;
    let distance = metres(point as Coordinate, geometry[nearest]);
    if (i && !last) {
      for (let j = cursor + 1; j < geometry.length - 1 && distance > 0.1; j++) {
        const d = metres(point as Coordinate, geometry[j]);
        if (d < distance) { distance = d; nearest = j; }
      }
    }
    if (!Number.isFinite(distance) || distance > 12) return;
    cursor = nearest;
    steps.push({ instruction: m.instruction.trim(), type: m.type, modifier: plainText(m.modifier) ? m.modifier : "",
      ...(Number.isFinite(raw[i].duration) && raw[i].duration >= 0 ? {durationSec: raw[i].duration} : {}),
      alongM: distances[cursor], cues: [] });
  }
  // Mapbox places spoken cues on the preceding step, measured backwards
  // from its end. Only consume plain announcements, never provider SSML.
  for (let i = 1; i < steps.length; i++) {
    const voice = raw[i-1].voiceInstructions;
    if (!Array.isArray(voice)) continue;
    for (const cue of voice.slice(0, 12)) {
      const remaining = cue?.distanceAlongGeometry;
      if (!Number.isFinite(remaining) || remaining < 0 || !plainText(cue.announcement)) continue;
      const atM = steps[i].alongM - remaining;
      if (atM >= steps[i-1].alongM - 12) steps[i].cues.push({ atM: Math.max(steps[i-1].alongM, atM), text: cue.announcement.trim() });
    }
    steps[i].cues.sort((a,b) => a.atM - b.atM);
  }
  return { language, steps };
}

export function sameRoad(a: Coordinate[], b: Coordinate[]) {
  return a.length === b.length && a.every(([x,y],i) => b[i][0] === x && b[i][1] === y);
}
