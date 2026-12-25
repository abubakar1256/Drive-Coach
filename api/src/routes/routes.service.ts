import { ForbiddenException, Injectable } from "@nestjs/common";
import { RouteStatus } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { DrivingRouteService } from "./driving-route.service";
import { RouteAccessService } from "./route-access.service";
import { publishedRoutePolicy } from "./published-route-policy";
import { publicFoundation } from "./official-route-foundation.service";
import { publishedDrivingResult } from "./published-driving-result";

@Injectable()
export class RoutesService {
  constructor(private readonly prisma: PrismaService, private readonly driving: DrivingRouteService, private readonly routeAccess: RouteAccessService) {}

  async list(centreSlug?: string) {
    const routes = await this.prisma.route.findMany({
      where: {
        ...publishedRoutePolicy,
        centre: {
          isPublished: true,
          ...(centreSlug ? { slug: centreSlug } : {}),
        },
      },
      include: {
        centre: { select: { slug: true, name: true, city: true, area: true } },
        _count: { select: { points: true } },
      },
      orderBy: [{ centre: { name: "asc" } }, { name: "asc" }],
    });
    return routes.map(route => ({ ...route, foundation: publicFoundation(route.foundation) }));
  }

  async getBySlug(slug: string) {
    const route = await this.prisma.route.findFirst({
      where: { slug, ...publishedRoutePolicy, centre: { isPublished: true } },
      include: {
        centre: {
          include: { _count: { select: { routes: { where: { status: "PUBLISHED", verificationStatus: { in: ["VERIFIED", "ROAD_VALIDATED"] }, reviewedBy: { not: null } } } } } },
        },
        points: { orderBy: { sequence: "asc" } },
      },
    });
    if (!route) return null;
    // Check the entire route, but do not leak paid waypoints/geometry through
    // the public preview. Free practice still gets the same quality gate.
    const driving = publishedDrivingResult(await this.driving.evaluate(route.points), route);
    return { ...route, foundation: publicFoundation(route.foundation), durationMin: driving.durationSec === null ? null : Math.ceil(driving.durationSec / 60), driving: { valid: driving.valid, issues: driving.issues, durationSec: driving.durationSec, distanceM: driving.distanceM, coordinates: [], ...(driving.durationWarnings ? { durationWarnings: driving.durationWarnings } : {}) }, points: [], access: { premium: false, preview: true, isFree: false, requiresAccess: true } };
  }

  async points(slug: string) {
    const route = await this.prisma.route.findFirst({
      where: { slug, ...publishedRoutePolicy, centre: { isPublished: true } },
      select: { id: true, centreId: true },
    });
    if (!route) return null;
    return [];
  }

  async getAccessibleBySlug(userId: string, slug: string) {
    const route = await this.prisma.route.findFirst({
      where: { slug, ...publishedRoutePolicy, centre: { isPublished: true } },
      include: {
        centre: { include: { _count: { select: { routes: { where: { status: "PUBLISHED", verificationStatus: { in: ["VERIFIED", "ROAD_VALIDATED"] }, reviewedBy: { not: null } } } } } } },
        points: { orderBy: { sequence: "asc" } },
      },
    });
    if (!route) return null;
    const access = await this.routeAccess.requireAccess(userId, route.id);
    const driving = publishedDrivingResult(await this.driving.evaluate(route.points), route);
    if (access.expiresAt && access.expiresAt <= new Date()) throw new ForbiddenException("Route access has expired");
    // Keep voice cues private to an active session, without mutating the cached result.
    const { navigation: _navigation, ...map } = driving;
    return { ...route, foundation: publicFoundation(route.foundation), points: access.premium ? route.points : route.points.map(p => ({ ...p, imageUrl: null, videoUrl: null })), durationMin: driving.durationSec === null ? null : Math.ceil(driving.durationSec / 60), driving: map, access: { premium: access.premium, preview: false, expiresAt: access.expiresAt } };
  }

  async accessiblePoints(userId: string, slug: string) {
    const route = await this.prisma.route.findFirst({
      where: { slug, ...publishedRoutePolicy, centre: { isPublished: true } },
      select: { id: true },
    });
    if (!route) return null;
    const access = await this.routeAccess.requireAccess(userId, route.id);
    const points = await this.prisma.routePoint.findMany({ where: { routeId: route.id }, orderBy: { sequence: "asc" } });
    return access.premium ? points : points.map(p => ({ ...p, imageUrl: null, videoUrl: null }));
  }
}
