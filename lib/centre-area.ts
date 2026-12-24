import { officialCentres } from "../api/src/exam-centres/official-centres";
import type { ApiCentre } from "./api";

type Location = Pick<ApiCentre, "slug" | "longitude" | "latitude">;

function coordinates(location?: Location | null): [number, number] | null {
  const { longitude, latitude } = location ?? {};
  if (typeof longitude !== "number" || typeof latitude !== "number") return null;
  // Directory coordinates are approximate Belgian area anchors, never route starts.
  if (!(longitude >= 2 && longitude <= 7 && latitude >= 49 && latitude <= 52)) return null;
  return [longitude, latitude];
}

export function centreArea(slug: string, centre?: Location | null) {
  const directorySlug = slug === "ghent-east" ? "sint-denijs-westrem" : slug;
  return (centre?.slug === slug ? coordinates(centre) : null)
    ?? coordinates(officialCentres.find(item => item.slug === directorySlug));
}
