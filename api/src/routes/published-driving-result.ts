import type { DrivingRoute } from "./driving-route.service";
import { durationIssues } from "./route-quality";

type ReviewedRoute = {
  status: string;
  verificationStatus: string;
  reviewedBy: string | null;
  verifiedAt: Date | null;
  durationMin: number | null;
};

// Publication validates the target duration. A provider's later time estimate
// is advisory for an already reviewed drive, while road failures stay blocking.
export function publishedDrivingResult(result: DrivingRoute, route: ReviewedRoute): DrivingRoute {
  const reviewed = route.status === "PUBLISHED"
    && ["VERIFIED", "ROAD_VALIDATED"].includes(route.verificationStatus)
    && Boolean(route.reviewedBy?.trim()) && Boolean(route.verifiedAt)
    && route.durationMin !== null && durationIssues(route.durationMin * 60).length === 0;
  const durationWarnings = durationIssues(result.durationSec);
  if (!reviewed || result.valid || !durationWarnings.length || !result.issues.length
    || result.issues.some(issue => !["UNDER_23_MINUTES", "OVER_27_MINUTES"].includes(issue))) return result;
  return { ...result, valid: true, issues: [], durationWarnings };
}
