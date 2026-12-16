export const publishedRoutePolicy = {
  status: "PUBLISHED" as const,
  verificationStatus: { in: ["VERIFIED", "ROAD_VALIDATED"] },
  reviewedBy: { not: null },
  // Keep legacy route metadata visible for review rather than silently deleting
  // catalogue entries. Published reads recheck roads and report duration changes.
  durationMin: { gte: 23 },
};

// Keep route labels and progression stable when administrators add or rename routes.
export const publishedRouteOrder = [{ createdAt: "asc" as const }, { id: "asc" as const }];
