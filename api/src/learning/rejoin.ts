import { BadRequestException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { IsDateString, IsIn, IsNumber, IsOptional, Max, Min } from "class-validator";
import { navigationInstructions, type NavigationLanguage } from "../routes/navigation-instructions";
import type { Coordinate } from "../routes/route-quality";
import { metres, snapshotDistance, type PracticeSnapshot } from "./practice-progress";

export class RejoinDto {
  @IsOptional() @IsIn(["start", "rejoin"]) destination?: "start" | "rejoin";
  @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @IsNumber() @Min(0) @Max(25) accuracyM!: number;
  @IsNumber() @Min(0) @Max(360) @IsOptional() heading?: number;
  @IsDateString() recordedAt!: string;
}

function pointAt(geometry: Coordinate[], offset: number): Coordinate {
  for (let i = 1; i < geometry.length; i++) {
    const a = geometry[i-1], b = geometry[i], length = metres(a,b);
    if (length && offset <= length) return [a[0]+(b[0]-a[0])*offset/length, a[1]+(b[1]-a[1])*offset/length];
    offset -= length;
  }
  return geometry[geometry.length-1];
}

// The saved drive owns the destination. Never accept an arbitrary target,
// shortcut to the loop finish, or grant progress for a detour.
export function returnTarget(snapshot: PracticeSnapshot, progress: number, visited: number) {
  const line = snapshot.geometry;
  if (!Array.isArray(line) || line.length < 3 || !Number.isFinite(progress) || progress < 0 || visited < 1) return;
  const length = snapshotDistance(line);
  if (length - progress < 30) return;
  const next = snapshot.points[visited];
  let offset = Math.min(progress + 55, length - 12);
  // Stop advancing the target at an outstanding anchor on the next stretch.
  if (next) {
    let best = Infinity;
    for (let m=progress; m<=progress+60 && m<length; m+=5) {
      const d = metres(next,pointAt(line,m));
      if (d < 20 && d < best) { best = d; offset = Math.min(m,length-12); }
    }
  }
  const target = pointAt(line,offset), ahead = pointAt(line,offset+12);
  const angle = Math.atan2((ahead[0]-target[0])*Math.cos(target[1]*Math.PI/180),ahead[1]-target[1])*180/Math.PI;
  return { target, offset, bearing: (Math.round(angle)+360)%360 };
}

export async function rejoinDrive(snapshot: PracticeSnapshot, progress: number, visited: number,
  fix: RejoinDto, language: NavigationLanguage, reserve: () => Promise<void>) {
  // A trip to the start is explicitly requested, before any practice progress.
  // The server chooses the destination on the session's checked road.
  const toStart = fix.destination === "start";
  const target = toStart
    ? progress === 0 && visited === 0 && snapshot.geometry?.length >= 3
      ? { target: snapshot.geometry[0], offset: 0, bearing: undefined } : undefined
    : returnTarget(snapshot,progress,visited);
  const origin: Coordinate = [fix.longitude,fix.latitude];
  const age = Date.now() - Date.parse(fix.recordedAt);
  if (!target || !Number.isFinite(age) || age > 9000 || age < -3000 || !Number.isFinite(fix.accuracyM) ||
      fix.accuracyM > 25 || fix.accuracyM < 0 || !origin.every(Number.isFinite) ||
      !target.target?.every(Number.isFinite) ||
      (!toStart && metres(origin,target.target) > 5000) || metres(origin,target.target) < 15)
    throw new BadRequestException("A recent position and valid drive target are required");
  const token = process.env.MAPBOX_DIRECTIONS_TOKEN ?? process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  if (!token) throw new ServiceUnavailableException("Routing unavailable");
  await reserve();
  const params = new URLSearchParams({
    access_token:token, geometries:"geojson", overview:"full", steps:"true",
    language:language === "nl" ? "nl-BE" : "en", voice_instructions:"true", voice_units:"metric",
    radiuses:"35;12", waypoints:"0;1"
  });
  // A parked driver's heading is unreliable. Allow arrival from either side.
  if (!toStart) params.set("bearings", (Number.isFinite(fix.heading) ? (Math.round(fix.heading!)%360)+",50" : "")+";"+target.bearing+",50");
  try {
    const url = "https://api.mapbox.com/directions/v5/mapbox/driving/"+origin.join(",")+";"+target.target.join(",")+"?"+params;
    const response = await fetch(url,{signal:AbortSignal.timeout(8000),cache:"no-store"});
    const body = await response.json();
    if (toStart && (body.code === "NoRoute" || body.code === "NoSegment" ||
        (response.status === 422 && body.code === "InvalidInput"))) {
      throw new UnprocessableEntityException("No driving directions available to the start point");
    }
    if (!response.ok) throw Error();
    const route = body.routes?.[0], geometry = route?.geometry?.coordinates;
    // Only automatic detours must stay local. Mapbox decides which trips to the start are routable.
    if (body.code !== "Ok" || !Array.isArray(geometry) || geometry.length < 2 ||
        (!toStart && (geometry.length > 12000 || route.duration > 2700)) ||
        geometry.some(p=>!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite) || Math.abs(p[0])>180 || Math.abs(p[1])>90) ||
        !Number.isFinite(route.duration) || route.duration<=0 ||
        metres(origin,geometry[0])>35 || metres(target.target,geometry.at(-1))>15 ||
        (!toStart && snapshotDistance(geometry)>20000)) throw Error();
    const navigation = navigationInstructions(route.legs,geometry,language);
    if (!navigation) throw Error();
    // The connector's end is a merge onto the saved route, never a stop.
    navigation.steps.at(-1)!.cues = [];
    // Compound turn announcements can also mention arrival before the last step.
    for (const step of navigation.steps) {
      step.cues = step.cues.filter(cue => !/\b(arriv\w*|destination|bestemming|aankomst|aangekomen)\b/i.test(cue.text));
    }
    return { geometry, navigation, progressM:0, durationSec:route.duration, rejoinM:target.offset,
      ...(toStart ? {destination:"start" as const} : {}) };
  } catch (error) {
    if (error instanceof UnprocessableEntityException) throw error;
    throw new ServiceUnavailableException("Could not verify a road back to the practice route");
  }
}
