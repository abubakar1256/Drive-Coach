import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../prisma.service";
import { CreatePracticeSessionDto, CreateReflectionDto, UpdatePracticeSessionDto, SaveDriveReviewDto } from "./dto/learning.dto";
import { rejoinDrive, type RejoinDto } from "./rejoin";
import { CreateTrackPointDto } from "./dto/track.dto";
import { DrivingRouteService } from "../routes/driving-route.service";
import { publishedDrivingResult } from "../routes/published-driving-result";
import { RouteAccessService } from "../routes/route-access.service";
import { sameRoad, type NavigationLanguage } from "../routes/navigation-instructions";
import { snapshotDistance, trackProgress, type PracticeSnapshot } from "./practice-progress";
import type { Prisma } from "@prisma/client";
import { BillingService } from "../billing/billing.service";
import { feedbackSummary } from "./smart-report";
import { buildDriveReport, gpsObservation, reviewItems } from "./drive-report";
import { PersonalizedPracticeService } from "./personalized-practice.service";
import { instructorPlan } from "./voice-instructor";
import { preparationFocus } from "./preparation-policy";
import { coverageFingerprint } from "./personalization-policy";
import { appendPoint, pointAnswers, type PointReflectionDto } from "./point-reflections";
import { durationIssues, geometryIssues } from "../routes/route-quality";

type Row = Record<string, any>;

@Injectable()
export class LearningService {
  constructor(private readonly prisma: PrismaService, private readonly driving: DrivingRouteService, private readonly routeAccess: RouteAccessService, private readonly billing: BillingService, @Optional() private readonly personalized?: PersonalizedPracticeService) {}

  private query<T extends Row = Row>(sql: string, ...values: unknown[]) {
    return this.prisma.$queryRawUnsafe<T[]>(sql, ...values);
  }

  async dashboard(userId: string) {
    const [userRows, favoriteRows, sessionRows, subscription, [stats]] = await Promise.all([
      this.query('SELECT "id", "email", "displayName", "role", "createdAt", "examDate" FROM "User" WHERE "id" = $1', userId),
      this.query('SELECT f."id", f."createdAt", r."id" AS "routeId", r."slug", r."name", r."durationMin", c."slug" AS "centreSlug", c."name" AS "centreName", c."city", COUNT(rp."id")::int AS "pointCount" FROM "Favorite" f JOIN "Route" r ON r."id" = f."routeId" JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "RoutePoint" rp ON rp."routeId" = r."id" WHERE f."userId" = $1 GROUP BY f."id", r."id", c."id" ORDER BY f."createdAt" DESC', userId),
      this.query('SELECT ps."id", ps."routeId", ps."startedAt", ps."completedAt", ps."completionKind", ps."durationSec", ps."completionPct", ps."notes", r."slug", r."name", c."name" AS "centreName", sr."speedCompliance", sr."rightOfWayConfidence", sr."roundaboutConfidence", sr."laneChangeConfidence", sr."observedSpeedKph", sr."speedLimitKph", sr."flaggedSpeeding", sr."missedRightOfWay", sr."overallFeeling", sr."difficultyCategories", sr."difficultyDetails", sr."instructorFeedback", sr."instructorCategories", sr."instructorNotes" FROM "PracticeSession" ps JOIN "Route" r ON r."id" = ps."routeId" JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "SelfReflection" sr ON sr."sessionId" = ps."id" AND sr."userId" = ps."userId" WHERE ps."userId" = $1 ORDER BY ps."createdAt" DESC LIMIT 8', userId),
      this.billing.subscription(userId),
      this.query(`SELECT (SELECT COUNT(*)::int FROM "Favorite" WHERE "userId"=$1) AS "favoriteCount",
        COUNT(*)::int AS "sessionCount",
        COUNT(*) FILTER (WHERE "completionKind"='COMPLETED' AND "completedAt" IS NOT NULL)::int AS "completedSessions",
        COALESCE(ROUND(AVG("completionPct")),0)::int AS "averageProgress"
        FROM (SELECT "completionKind","completedAt","completionPct" FROM "PracticeSession" WHERE "userId"=$1
          UNION ALL SELECT "completionKind","completedAt","completionPct" FROM "HometownSession" WHERE "userId"=$1) drives`, userId),
    ]);
    if (!userRows[0]) throw new NotFoundException("User not found");
    const sessions = sessionRows.map((row) => this.sessionShape(row));
    const reflection = sessionRows.find((row) => row.speedCompliance !== null || row.rightOfWayConfidence !== null || row.roundaboutConfidence !== null || row.laneChangeConfidence !== null || row.observedSpeedKph !== null || row.speedLimitKph !== null || row.flaggedSpeeding || row.missedRightOfWay);
    return { user: userRows[0], subscription, stats, favorites: favoriteRows, sessions, recommendations: this.recommendations(reflection) };
  }

  async listFavorites(userId: string) {
    return this.query('SELECT f."id", f."createdAt", r."id" AS "routeId", r."slug", r."name", r."durationMin", c."slug" AS "centreSlug", c."name" AS "centreName", c."city", COUNT(rp."id")::int AS "pointCount" FROM "Favorite" f JOIN "Route" r ON r."id" = f."routeId" JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "RoutePoint" rp ON rp."routeId" = r."id" WHERE f."userId" = $1 GROUP BY f."id", r."id", c."id" ORDER BY f."createdAt" DESC', userId);
  }

  async addFavorite(userId: string, routeId: string) {
    const route = await this.query('SELECT r."id" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" WHERE r."id" = $1 AND r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true', routeId);
    if (!route[0]) throw new NotFoundException("Published route not found");
    await this.prisma.$executeRawUnsafe('INSERT INTO "Favorite" ("id", "userId", "routeId") VALUES ($1, $2, $3) ON CONFLICT ("userId", "routeId") DO NOTHING', randomUUID(), userId, routeId);
    await this.audit(userId, "FAVORITE_ADDED", "Route", routeId);
    return { success: true, routeId };
  }

  async removeFavorite(userId: string, routeId: string) {
    await this.prisma.$executeRawUnsafe('DELETE FROM "Favorite" WHERE "userId" = $1 AND "routeId" = $2', userId, routeId);
    await this.audit(userId, "FAVORITE_REMOVED", "Route", routeId);
    return { success: true };
  }

  async listSessions(userId: string) {
    const rows = await this.query('SELECT (jsonb_typeof(ps."routeSnapshot") = \'object\') AS "recordingEligible", ps."id", ps."routeId", ps."startedAt", ps."completedAt", ps."completionKind", ps."durationSec", ps."completionPct", ps."notes", r."slug", r."name", c."name" AS "centreName", sr."speedCompliance", sr."rightOfWayConfidence", sr."roundaboutConfidence", sr."laneChangeConfidence", sr."observedSpeedKph", sr."speedLimitKph", sr."flaggedSpeeding", sr."missedRightOfWay" FROM "PracticeSession" ps JOIN "Route" r ON r."id" = ps."routeId" JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "SelfReflection" sr ON sr."sessionId" = ps."id" WHERE ps."userId" = $1 ORDER BY ps."createdAt" DESC', userId);
    return rows.map((row) => ({ ...this.sessionShape(row), recordingEligible: row.recordingEligible === true && !row.completedAt }));
  }

  async reviewPoints(userId:string,id:string,body?:PointReflectionDto) {
    return this.prisma.$transaction(async tx=>{
      if(body) await tx.$queryRawUnsafe('SELECT "id" FROM "PracticeSession" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE',id,userId);
      const session=await tx.practiceSession.findFirst({where:{id,userId},include:{route:{include:{
        centre:{select:{slug:true}},points:{orderBy:{sequence:"asc"}}
      }}}});
      if(!session) throw new NotFoundException("Practice session not found");
      const access=await this.routeAccess.requireAccess(userId,session.routeId);
      const snap=session.routeSnapshot as Prisma.JsonObject|null;
      const {route}=session,total=route.points.length;
      if(!snap || !total || !Array.isArray(snap.points) || snap.points.length!==total ||
         snap.routeFingerprint!==coverageFingerprint(route))
        throw new ConflictException("The route has changed. Start a new drive for this version.");
      const visited=Math.min(session.visitedPoints,total);
      const saved=pointAnswers(snap.pointReflections,visited,total);
      const answers=body?appendPoint(saved,visited,body):saved;
      if(answers!==saved) await tx.practiceSession.update({where:{id},data:{
        routeSnapshot:{...snap,pointReflections:answers,pointsReviewed:answers.length===total,
          lastPointReviewAt:answers[answers.length-1].savedAt} as Prisma.InputJsonObject
      }});
      const current=answers.length<visited ? route.points[answers.length] : null;
      return {id,centre:route.centre.slug,paid:access.premium,completed:session.completionKind==="COMPLETED",
        total,visited,answers,next:current?{number:answers.length+1,title:current.title}:null};
    });
  }

  async driveReport(userId: string, id: string) {
    const session = await this.prisma.practiceSession.findFirst({ where: { id, userId }, include: {
      route: { select: { name: true, slug: true, centre: {select: {slug:true}} } },
      reflection: { select: { userId:true,overallFeeling:true,difficultyCategories:true,instructorFeedback:true,instructorCategories:true,instructorNotes:true } }
    } });
    if (!session) throw new NotFoundException("Practice session not found");
    const samples = await this.prisma.practiceTrackPoint.findMany({ where: { sessionId: id }, orderBy: { recordedAt: "asc" }, take: 20001 });
    const truncated = samples.length > 20000;
    let routeVisible = true;
    try { await this.routeAccess.requireAccess(userId, session.routeId); }
    catch (error) { if (error instanceof ForbiddenException || error instanceof NotFoundException) routeVisible = false; else throw error; }
    const report = buildDriveReport(session, samples.slice(0, 20000));
    // A historical practice report is not a back door to an expired paid route.
    return { id, route: session.route, ...report, completed: session.completionKind === "COMPLETED" && !!session.completedAt,
      feedback:feedbackSummary(session.reflection?.userId===userId?session.reflection:null,report.review),
      reflected: session.reflection?.userId === userId, geometry: routeVisible ? report.geometry : [], routeVisible, truncated };
  }

  async saveDriveReview(userId: string, id: string, dto: SaveDriveReviewDto) {
    if (!dto.ratings || Object.keys(dto.ratings).length > reviewItems.length || Object.entries(dto.ratings).some(([key, value]) => !reviewItems.includes(key as typeof reviewItems[number]) || !["good", "practice", "not_assessed"].includes(value))) throw new BadRequestException("Invalid checklist ratings");
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "PracticeSession" WHERE "id" = $1 AND "userId" = $2 FOR UPDATE', id, userId);
      const session = await tx.practiceSession.findFirst({ where: { id, userId },include:{
        reflection:{select:{userId:true,overallFeeling:true,difficultyCategories:true,instructorFeedback:true,instructorCategories:true,instructorNotes:true}}
      } });
      if (!session) throw new NotFoundException("Practice session not found");
      if (!session.completedAt) throw new BadRequestException("End practice before completing your review while safely parked");
      if (!session.routeSnapshot) throw new BadRequestException("Legacy session has no route snapshot");
      const snapshot = session.routeSnapshot as unknown as Record<string, Prisma.InputJsonValue>;
      // Additive session metadata; preserve the immutable route geometry and unrelated reflection.
      await tx.practiceSession.update({ where: { id }, data: { routeSnapshot: { ...snapshot, coachingReview: { source: dto.source, ratings: { ...dto.ratings }, notes: dto.notes, savedAt: new Date().toISOString() } } } });
      await tx.auditLog.create({ data: { userId, action: "DRIVE_REVIEW_SAVED", entity: "PracticeSession", entityId: id, metadata: { source: dto.source } } });
      return { success:true,feedback:feedbackSummary(session.reflection?.userId===userId?session.reflection:null,dto) };
    });
  }

  async routeAssistant(userId: string, routeId: string) {
    await this.routeAccess.requireAccess(userId, routeId);
    const route = await this.query('SELECT r."id", r."slug", r."name", c."name" AS "centreName", rp."sequence", rp."title", rp."description", rp."warning", rp."category" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" JOIN "RoutePoint" rp ON rp."routeId" = r."id" WHERE r."id" = $1 AND r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true ORDER BY rp."sequence"', routeId);
    if (!route[0]) throw new NotFoundException("Published route not found");
    const reflections = await this.query('SELECT sr."speedCompliance", sr."rightOfWayConfidence", sr."roundaboutConfidence", sr."laneChangeConfidence", sr."observedSpeedKph", sr."speedLimitKph", sr."flaggedSpeeding", sr."missedRightOfWay", sr."difficultyCategories", sr."difficultyDetails", sr."instructorCategories" FROM "SelfReflection" sr JOIN "PracticeSession" ps ON ps."id" = sr."sessionId" WHERE sr."userId" = $1 ORDER BY sr."createdAt" DESC LIMIT 1', userId);
    const reflection = reflections[0];
    const focus = this.focus(reflection);
    return { mode: "grounded-route-coach", route: { id: route[0].id, slug: route[0].slug, name: route[0].name, centreName: route[0].centreName }, focus, checklist: route.map((point) => ({ sequence: point.sequence, title: point.title, instruction: point.warning || point.description || `Prepare for ${point.category}.` })), safety: "This coach only summarizes published RoutePilot points and your reflection. It does not alter the official route or replace an instructor." };
  }

  async driveCoach(userId: string, routeId?: string, mode = "COACH") {
    const coachingMode = this.coachingMode(mode);
    const weaknessRows = await this.query('SELECT uwh."occurrenceCount", uwh."lastSeenAt", w."code", w."label", ds."code" AS "skillCode", ds."name" AS "skillName" FROM "UserWeaknessHistory" uwh JOIN "Weakness" w ON w."id" = uwh."weaknessId" JOIN "DrivingSkill" ds ON ds."id" = w."skillId" WHERE uwh."userId" = $1 AND w."active" = true ORDER BY uwh."occurrenceCount" DESC, uwh."lastSeenAt" DESC LIMIT 8', userId);
    const focus = weaknessRows[0] ? { skill: weaknessRows[0].skillName, skillCode: weaknessRows[0].skillCode, message: `Based on your recent practice, focus on ${weaknessRows[0].label.toLowerCase()} before your next drive.` } : { skill: "Start with a reflection", skillCode: null, message: "Complete a practice reflection to build your personal Drive Coach plan." };
    const recommendationRows = await this.query('SELECT r."id", r."slug", r."name", r."durationMin", c."name" AS "centreName", COALESCE(SUM(CASE WHEN uwh."id" IS NOT NULL THEN rsc."coverageWeight" * (1 + LEAST(uwh."occurrenceCount", 5)) ELSE 0 END), 0)::int AS "score", COALESCE(ARRAY_AGG(DISTINCT ds."code") FILTER (WHERE uwh."id" IS NOT NULL), ARRAY[]::text[]) AS "matchedSkills" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "RouteSkillCoverage" rsc ON rsc."routeId" = r."id" AND rsc."verified" = true LEFT JOIN "DrivingSkill" ds ON ds."id" = rsc."skillId" LEFT JOIN "UserWeaknessHistory" uwh ON uwh."userId" = $1 AND uwh."weaknessId" IN (SELECT w2."id" FROM "Weakness" w2 WHERE w2."skillId" = ds."id") WHERE r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true AND ($2::text IS NULL OR r."id" <> $2) GROUP BY r."id", c."id" ORDER BY "score" DESC, r."name" ASC LIMIT 3', userId, routeId ?? null);
    let recommendations: Row[] = recommendationRows.map((row) => ({ id: row.id, slug: row.slug, name: row.name, durationMin: row.durationMin, centreName: row.centreName, score: row.score, matchedSkills: row.matchedSkills ?? [], reason: row.score > 0 ? `${row.name} covers your recent focus: ${(row.matchedSkills ?? []).join(", ")}.` : `${row.name} is a published practice option; current access must be checked.` }));
    const tipLimit = coachingMode === "LIGHT" ? 3 : coachingMode === "INTENSIVE" ? 8 : 5;
    const tips = await this.query(`SELECT DISTINCT ON (vt."id") vt."code", vt."voiceTextEn", vt."voiceTextNl", vt."skillId", ds."code" AS "skillCode", ds."name" AS "skillName", COALESCE(uwh."occurrenceCount", 0)::int AS "occurrenceCount" FROM "VerifiedTip" vt JOIN "DrivingSkill" ds ON ds."id" = vt."skillId" LEFT JOIN "WeaknessTip" wt ON wt."tipId" = vt."id" LEFT JOIN "Weakness" w ON w."id" = wt."weaknessId" LEFT JOIN "UserWeaknessHistory" uwh ON uwh."weaknessId" = w."id" AND uwh."userId" = $1 WHERE vt."verified" = true AND vt."adminApproved" = true ORDER BY vt."id", "occurrenceCount" DESC, vt."priority" DESC LIMIT ${tipLimit}`, userId);
    let route: Row | null = null;
    if (routeId) {
      const routeRows = await this.query('SELECT r."id", r."slug", r."name", c."name" AS "centreName" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" WHERE r."id" = $1 AND r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true', routeId);
      route = routeRows[0] ?? null;
    }
    const rideRows = await this.query<{ completedRides: number }>('SELECT COUNT(*)::int AS "completedRides" FROM "PracticeSession" WHERE "userId" = $1 AND "completionKind" = \'COMPLETED\'', userId);
    const completedRides = rideRows[0]?.completedRides ?? 0;
    const practicePlan = { completedRides, ready: completedRides >= 5, message: completedRides >= 5 ? "Your recent rides are enough to keep a focused practice plan." : `${5 - completedRides} more completed ride${5 - completedRides === 1 ? "" : "s"} will make the plan more reliable.`, priorities: weaknessRows.slice(0, 3).map((weakness) => ({ code: weakness.code, label: weakness.label, occurrences: weakness.occurrenceCount, skill: weakness.skillName })) };
    if(this.personalized){
      if(routeId)await this.routeAccess.requireAccess(userId,routeId);
      const plan=await this.personalized.recommendations(userId);
      recommendations=plan.routes.filter(r=>r.unlocked&&r.id!==routeId).slice(0,3).map(r=>({...r,matchedSkills:r.matched.map(m=>m.code)}));
      // Reading a coach is not a recommendation-write job or a paid-voice bypass.
      if(!(await this.billing.entitlements(userId)).features.aiChat)tips.splice(0,tips.length);
    }
    return { mode: coachingMode, focus, route, weaknesses: weaknessRows, tips, recommendations, practicePlan, safety: "Drive Coach only uses user reflections plus verified route and tip data. It does not change official routes, invent traffic rules or make pass/fail decisions." };
  }

  async triggerVoiceTip(userId: string, routePointId: string, distanceM: number, sessionId?: string, mode = "COACH") {
    const point = await this.prisma.routePoint.findUnique({ where: { id: routePointId }, select: { routeId: true } });
    if (!point) throw new NotFoundException("Route point not found");
    const access = await this.routeAccess.requireAccess(userId, point.routeId);
    if (!access.premium) throw new BadRequestException("Paid route access required for voice guidance");
    if (sessionId && !await this.prisma.practiceSession.findFirst({ where: { id: sessionId, userId, routeId: point.routeId, completedAt: null } })) throw new NotFoundException("Active practice session not found");
    const coachingMode = this.coachingMode(mode);
    if (!Number.isFinite(distanceM) || distanceM < 0 || distanceM > 1000) return { speak: false, reason: "Distance is outside the safe trigger range." };
    const rows = await this.query('SELECT vt."id", vt."code", vt."voiceTextEn", vt."voiceTextNl", vt."voiceTextFr", vt."priority", vt."cooldownSeconds", ds."code" AS "skillCode", ds."name" AS "skillName", COALESCE(MAX(uwh."occurrenceCount"), 0)::int AS "occurrenceCount" FROM "RoutePoint" rp JOIN "Route" r ON r."id" = rp."routeId" AND r."status" = \'PUBLISHED\' JOIN "ExamCentre" c ON c."id" = r."centreId" AND c."isPublished" = true JOIN "DrivingSkill" ds ON ds."code" = CASE LOWER(rp."category") WHEN \'roundabout\' THEN \'ROUNDABOUT\' WHEN \'lane-change\' THEN \'LANE_CHANGE\' WHEN \'speed-zone\' THEN \'SPEED\' WHEN \'traffic-light\' THEN \'SIGNS\' ELSE \'OBSERVATION\' END JOIN "VerifiedTip" vt ON vt."skillId" = ds."id" LEFT JOIN "WeaknessTip" wt ON wt."tipId" = vt."id" LEFT JOIN "UserWeaknessHistory" uwh ON uwh."weaknessId" = wt."weaknessId" AND uwh."userId" = $1 WHERE rp."id" = $2 AND vt."verified" = true AND vt."adminApproved" = true AND $3 <= COALESCE(vt."maxTriggerDistanceM", 180) AND $3 >= COALESCE(vt."minTriggerDistanceM", 0) AND NOT EXISTS (SELECT 1 FROM "TipDeliveryHistory" td WHERE td."userId" = $1 AND td."tipId" = vt."id" AND td."deliveredAt" > NOW() - make_interval(secs => vt."cooldownSeconds")) GROUP BY vt."id", vt."code", vt."voiceTextEn", vt."voiceTextNl", vt."voiceTextFr", vt."priority", vt."cooldownSeconds", ds."code", ds."name" ORDER BY "occurrenceCount" DESC, vt."priority" DESC LIMIT 1', userId, routePointId, distanceM);
    const tip = rows[0];
    if (!tip) return { speak: false, reason: coachingMode === "LIGHT" ? "No high-priority verified reminder is due." : "No verified reminder is due at this point." };
    await this.prisma.$executeRawUnsafe('INSERT INTO "TipDeliveryHistory" ("id", "userId", "tipId", "sessionId", "routePointId") VALUES ($1,$2,$3,$4,$5)', randomUUID(), userId, tip.id, sessionId ?? null, routePointId);
    return { speak: true, mode: coachingMode, tip: { code: tip.code, skillCode: tip.skillCode, skillName: tip.skillName, voiceTextEn: tip.voiceTextEn, voiceTextNl: tip.voiceTextNl, voiceTextFr: tip.voiceTextFr }, safety: "This is an admin-approved verified reminder tied to a published route point." };
  }

  async routeRecommendation(userId: string, routeId: string) {
    if (this.personalized) {
      const selected=await this.routeAccess.requireAccess(userId,routeId);
      const plan=await this.personalized.recommendations(userId,selected.route.centreId);
      const next=plan.routes.find(r=>r.id!==routeId&&r.unlocked);
      return {mode:"evidence-based-preparation",focus:{skill:plan.focus.items[0]?.label??"General preparation",message:plan.focus.pacing},route:next?{...next,pointCount:null}:null,reason:next?.reason??"No alternative accessible reviewed route is currently available. Check your centre catalogue without changing your trial.",safety:plan.safety};
    }
    const selected = await this.query('SELECT r."id", r."centreId", r."name", c."name" AS "centreName" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" WHERE r."id" = $1 AND r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true', routeId);
    if (!selected[0]) throw new NotFoundException("Published route not found");
    const reflections = await this.query('SELECT sr."speedCompliance", sr."rightOfWayConfidence", sr."roundaboutConfidence", sr."laneChangeConfidence", sr."observedSpeedKph", sr."speedLimitKph", sr."flaggedSpeeding", sr."missedRightOfWay", sr."difficultyCategories", sr."difficultyDetails", sr."instructorCategories" FROM "SelfReflection" sr JOIN "PracticeSession" ps ON ps."id" = sr."sessionId" WHERE sr."userId" = $1 ORDER BY sr."createdAt" DESC LIMIT 1', userId);
    const reflection = reflections[0];
    const focus = this.focus(reflection);
    const candidates = await this.query('SELECT r."id", r."slug", r."name", r."durationMin", c."name" AS "centreName", rp."category", rp."warning", rp."description" FROM "Route" r JOIN "ExamCentre" c ON c."id" = r."centreId" LEFT JOIN "RoutePoint" rp ON rp."routeId" = r."id" WHERE r."centreId" = $1 AND r."id" <> $2 AND r."status" = \'PUBLISHED\' AND r."verificationStatus" IN (\'VERIFIED\', \'ROAD_VALIDATED\') AND r."reviewedBy" IS NOT NULL AND c."isPublished" = true ORDER BY r."name", rp."sequence"', selected[0].centreId, routeId);
    const grouped = new Map<string, any>();
    for (const row of candidates) { const entry = grouped.get(row.id) ?? { id: row.id, slug: row.slug, name: row.name, durationMin: row.durationMin, centreName: row.centreName, points: [] as any[] }; entry.points.push(row); grouped.set(row.id, entry); }
    const ranked = [...grouped.values()].map((candidate) => { const text = candidate.points.map((point: Row) => `${point.category} ${point.warning ?? ""} ${point.description ?? ""}`.toLowerCase()).join(" "); const score = focus.keywords.reduce((total, keyword) => total + (text.includes(keyword) ? 1 : 0), 0); return { candidate, score }; }).sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name));
    const recommendation = ranked[0]?.candidate;
    return { mode: "safe-adaptive-route-recommendation", focus: { skill: focus.skill, message: focus.message }, route: recommendation ? { id: recommendation.id, slug: recommendation.slug, name: recommendation.name, centreName: recommendation.centreName, durationMin: recommendation.durationMin, pointCount: recommendation.points.length } : null, reason: recommendation ? `Based on your latest reflection, ${recommendation.name} is the next approved route to practise ${focus.skill.toLowerCase()}.` : `No alternative approved route is published for ${selected[0].centreName} yet. Ask an admin to publish another official route.`, safety: "Recommendations only select from published official routes. The system never invents or changes an official driving-test route." };
  }

  async navigation(userId: string, id: string, language: NavigationLanguage) {
    const session = await this.prisma.practiceSession.findFirst({ where: { id, userId, completedAt: null } });
    if (!session?.routeSnapshot) throw new NotFoundException("Active practice session required");
    const access = await this.routeAccess.requireAccess(userId, session.routeId);
    const points = await this.prisma.routePoint.findMany({
      where: { routeId: session.routeId }, orderBy: { sequence: "asc" },
      include: { features: { where: { verified:true }, select: { featureCode:true, verified:true } } }
    });
    const snapshot = session.routeSnapshot as unknown as PracticeSnapshot & {routeFingerprint?:string};
    const driving = publishedDrivingResult(await this.driving.evaluate(points, 50, language), access.route);
    if (access.expiresAt && access.expiresAt <= new Date()) throw new ForbiddenException("Route access expired");
    if (!driving.valid || !driving.navigation || !sameRoad(snapshot.geometry, driving.coordinates)) {
      throw new ConflictException("No matching directions for this saved drive");
    }
    const plan = { navigation: driving.navigation, geometry: snapshot.geometry, progressM: session.progressM, durationSec: driving.durationSec,
      started: session.visitedPoints > 0 || session.progressM > 0 };
    if (!access.premium) return plan;
    const recent = await this.prisma.selfReflection.findFirst({
      where:{userId, session:{completedAt:{not:null},route:{centreId:access.route.centreId}}},
      orderBy:[{updatedAt:"desc"},{id:"desc"}],
      select:{difficultyCategories:true,instructorFeedback:true,instructorCategories:true,flaggedSpeeding:true,missedRightOfWay:true,
        speedCompliance:true,rightOfWayConfidence:true,roundaboutConfidence:true,laneChangeConfidence:true}
    });
    const focus = preparationFocus("BEGINNER",recent).items.map(item=>item.code);
    const current = snapshot.routeFingerprint === coverageFingerprint({...access.route,points});
    const reviewed = access.route.verificationStatus==="VERIFIED" && !!access.route.verifiedAt && !!access.route.reviewedBy;
    return {...plan, instructor: instructorPlan(driving.navigation,snapshot.geometry,focus,current?points:[],reviewed)};
  }

  async rejoin(userId: string, id: string, fix: RejoinDto, language: NavigationLanguage) {
    const session = await this.prisma.practiceSession.findFirst({where:{id,userId,completedAt:null}});
    if (!session?.routeSnapshot || !this.personalized) throw new NotFoundException("Active practice required");
    await this.routeAccess.requireAccess(userId,session.routeId);
    return rejoinDrive(session.routeSnapshot as unknown as PracticeSnapshot,session.progressM,session.visitedPoints,
      fix,language,()=>this.personalized!.reserveRejoin(userId,fix.destination));
  }

  async startSession(userId: string, dto: CreatePracticeSessionDto) {
    const access = await this.routeAccess.requireAccess(userId, dto.routeId);
    const points = await this.prisma.routePoint.findMany({ where: { routeId: dto.routeId }, orderBy: { sequence: "asc" } });
    const driving = await this.driving.requireValid(points, access.route);
    const snapshot = { geometry: driving.coordinates, points: points.map(p => [p.longitude, p.latitude]) as [number,number][], distanceM: snapshotDistance(driving.coordinates), durationSec:driving.durationSec, routeVersion:access.route.version, routeFingerprint:coverageFingerprint({...access.route,points}) };
    if (snapshot.distanceM <= 0) throw new BadRequestException("Driving geometry unavailable");
    const session = await this.prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", `practice:${userId}:${dto.routeId}`);
      const existing = await tx.practiceSession.findFirst({ where: { userId, routeId: dto.routeId, completedAt: null,  }, orderBy: { startedAt: "desc" } });
      if (existing?.routeSnapshot) return existing;
      return tx.practiceSession.create({ data: { userId, routeId: dto.routeId, routeSnapshot: snapshot as unknown as Prisma.InputJsonValue } });
    });
    await this.audit(userId, "PRACTICE_STARTED", "PracticeSession", session.id);
    return { ...session, route: access.route };
  }

  async repeatSession(userId:string,id:string,expectedRouteId?:string) {
    const previous=await this.prisma.practiceSession.findFirst({where:{id,userId}});
    if(!previous?.completedAt)throw new NotFoundException("Ended practice session not found");
    if(expectedRouteId&&expectedRouteId!==previous.routeId)throw new ConflictException("The saved session belongs to another route. Open its matching route page.");
    const access=await this.routeAccess.requireAccess(userId,previous.routeId);
    const points=await this.prisma.routePoint.findMany({where:{routeId:previous.routeId},orderBy:{sequence:"asc"}});
    const old=previous.routeSnapshot as any;
    const savedDurationIssues = durationIssues(old?.durationSec);
    const savedDriving = publishedDrivingResult({ valid: !savedDurationIssues.length, issues: savedDurationIssues, durationSec: old?.durationSec, distanceM: old?.distanceM, coordinates: old?.geometry }, access.route);
    if(!old||!Array.isArray(old.geometry)||!savedDriving.valid||geometryIssues(old.geometry).length||old.routeVersion!==access.route.version||old.routeFingerprint!==coverageFingerprint({...access.route,points}))throw new ConflictException("This saved version needs a fresh check, or predates versioned practice. Open the current route to start a newly checked session; your old report is preserved.");
    const {coachingReview,seriesReflection,pointReflections,pointsReviewed,lastPointReviewAt,...snapshot}=old;
    return this.prisma.$transaction(async tx=>{
      await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))",`practice:${userId}:${previous.routeId}`);
      if(await tx.practiceSession.findFirst({where:{userId,routeId:previous.routeId,completedAt:null}}))throw new ConflictException("End the active practice for this route before repeating a saved drive");
      const session=await tx.practiceSession.create({data:{userId,routeId:previous.routeId,routeSnapshot:snapshot}});
      await tx.auditLog.create({data:{userId,action:"PRACTICE_REPEATED_SAME_VERSION",entity:"PracticeSession",entityId:session.id,metadata:{sourceSessionId:id,routeVersion:old.routeVersion}}});
      return {...session,route:access.route};
    });
  }

  async updateSession(userId: string, id: string, dto: UpdatePracticeSessionDto) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "PracticeSession" WHERE "id" = $1 AND "userId" = $2 FOR UPDATE', id, userId);
      const session = await tx.practiceSession.findFirst({ where: { id, userId } });
      if (!session) throw new NotFoundException("Practice session not found");
      if (session.completedAt) return { success: true, ...session };
      const snapshot = session.routeSnapshot as PracticeSnapshot | null;
      const finished = Boolean(snapshot && session.visitedPoints >= snapshot.points.length && session.progressM >= snapshot.distanceM * 0.95);
      const completionPct = finished ? 100 : session.completionPct;
      const updated = await tx.practiceSession.update({ where: { id }, data: { notes: dto.notes ?? session.notes, ...(dto.complete ? { completedAt: new Date(), durationSec: Math.max(0, Math.floor((Date.now() - session.startedAt.getTime()) / 1000)), completionPct, completionKind: finished ? "COMPLETED" : "ENDED" } : {}) } });
      if (dto.complete) {
        await tx.auditLog.create({ data: { userId, action: "PRACTICE_ENDED", entity: "PracticeSession", entityId: id, metadata: { completionPct, routeFollowingOnly: true } } });
        await tx.notification.createMany({ data: [{ userId, type: "PRACTICE_ENDED", title: "Practice saved", body: `Your route-following progress was ${completionPct}%.${finished ? " Add your route reflection when parked." : ""}`, dedupeKey: `practice-ended:${id}` }], skipDuplicates: true });
        if (finished) await tx.routeAssignment.updateMany({ where: { routeId: session.routeId, completedAt: null, enrollment: { studentId: userId, status: "ACTIVE" } }, data: { completedAt: new Date() } });
      }
      return { success: true, ...updated };
    });
  }

  async saveReflection(userId: string, sessionId: string, dto: CreateReflectionDto) {
    const session = await this.prisma.practiceSession.findFirst({
      where: { id:sessionId, userId }, select: { completedAt:true, completionKind:true, routeId:true }
    });
    if (!session) throw new NotFoundException("Practice session not found");
    if (!session.completedAt || session.completionKind !== "COMPLETED")
      throw new ConflictException("Complete the whole route before reflecting.");
    if (!dto.overallFeeling) throw new BadRequestException("Choose how the drive went.");
    await this.routeAccess.requireAccess(userId, session.routeId);
    const speedingObserved = dto.observedSpeedKph !== undefined && dto.speedLimitKph !== undefined && dto.observedSpeedKph > dto.speedLimitKph;
    return this.prisma.$transaction(async tx => {
      const inserted = await tx.$executeRawUnsafe('INSERT INTO "SelfReflection" ("id", "sessionId", "userId", "speedCompliance", "rightOfWayConfidence", "roundaboutConfidence", "laneChangeConfidence", "observedSpeedKph", "speedLimitKph", "flaggedSpeeding", "missedRightOfWay", "overallFeeling", "difficultyCategories", "difficultyDetails", "instructorFeedback", "instructorCategories", "instructorNotes", "notes", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,NOW()) ON CONFLICT ("sessionId") DO NOTHING', randomUUID(), sessionId, userId, dto.speedCompliance ?? null, dto.rightOfWayConfidence ?? null, dto.roundaboutConfidence ?? null, dto.laneChangeConfidence ?? null, dto.observedSpeedKph ?? null, dto.speedLimitKph ?? null, dto.flaggedSpeeding || speedingObserved, dto.missedRightOfWay ?? false, dto.overallFeeling ?? null, dto.difficultyCategories ?? [], JSON.stringify(dto.difficultyDetails ?? {}), dto.instructorFeedback ?? null, dto.instructorCategories ?? [], dto.instructorNotes ?? null, dto.notes ?? null);
      if (!inserted) return { success:true, sessionId, alreadySaved:true };
      await this.recordWeaknesses(tx, userId, sessionId, dto, speedingObserved);
      await tx.auditLog.create({data:{userId,action:"REFLECTION_SAVED",entity:"PracticeSession",entityId:sessionId}});
      return { success:true, sessionId, recommendations:this.recommendations(dto) };
    });
  }

  async recordTrackPoint(userId: string, sessionId: string, dto: CreateTrackPointDto) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "PracticeSession" WHERE "id" = $1 AND "userId" = $2 FOR UPDATE', sessionId, userId);
      const session = await tx.practiceSession.findFirst({ where: { id: sessionId, userId } });
      if (!session) throw new NotFoundException("Practice session not found");
      if (session.completedAt) throw new BadRequestException("Practice session has ended");
      await this.routeAccess.requireAccess(userId, session.routeId);
      const snapshot = session.routeSnapshot as PracticeSnapshot | null;
      if (!snapshot) throw new BadRequestException("Restart this legacy session to capture reviewed route geometry");
      if (dto.recordedAt) {
        const age = Date.now() - new Date(dto.recordedAt).getTime();
        if (!Number.isFinite(age) || age > 60000 || age < -15000) return { accepted: false, reason: "STALE_GPS", completionPct: session.completionPct, feedback: { status: "unavailable", confidence: "low", distanceFromRouteM: null } };
      }
      const last = await tx.practiceTrackPoint.findFirst({ where: { sessionId }, orderBy: { recordedAt: "desc" } });
      const now = new Date();
      if (last && now.getTime() - last.recordedAt.getTime() < 1000) return { accepted: false, reason: "GPS_THROTTLED", completionPct: session.completionPct };
      const result = trackProgress(snapshot, session.progressM, session.visitedPoints, [dto.longitude, dto.latitude], dto.accuracyM, last ? (now.getTime() - last.recordedAt.getTime()) / 1000 : 1);
      if (result.reason === "AWAITING_START") return { ...result, completionPct:session.completionPct };
      // Keep consented, throttled samples even when route-progress rejects them:
      // otherwise off-route/weak-signal observations disappear from the report.
      await tx.practiceTrackPoint.create({ data: { sessionId, latitude: dto.latitude, longitude: dto.longitude, accuracyM: dto.accuracyM, speedKph: dto.speedKph, recordedAt: now } });
      const feedback = gpsObservation(snapshot, { ...dto, accuracyM: dto.accuracyM ?? null, speedKph: dto.speedKph ?? null, recordedAt: now });
      if (!result.accepted) return { ...result, completionPct: session.completionPct, feedback };
      const completionPct = Math.min(99, Math.floor(result.progressM / snapshot.distanceM * 100));
      await tx.practiceSession.update({ where: { id: sessionId }, data: { progressM: result.progressM, visitedPoints: result.visited, completionPct: Math.max(session.completionPct, completionPct) } });
      return { accepted: true, completionPct: Math.max(session.completionPct, completionPct), visitedPoints: result.visited, pointCount: snapshot.points.length, feedback };
    });
  }

  private async recordWeaknesses(tx: Prisma.TransactionClient, userId: string, sessionId: string, dto: CreateReflectionDto, speedingObserved: boolean) {
    const codes = new Set<string>();
    const categories = new Set([...(dto.difficultyCategories ?? []), ...(dto.instructorCategories ?? [])]);
    if (speedingObserved || dto.flaggedSpeeding || (dto.speedCompliance ?? 5) <= 2) codes.add("SPEED_TOO_FAST_ZONE");
    if (categories.has("speed")) codes.add("SPEED_TOO_FAST_ZONE");
    if (dto.missedRightOfWay || (dto.rightOfWayConfidence ?? 5) <= 2) codes.add("PRIORITY_RIGHT_UNCERTAIN");
    if (categories.has("priority")) codes.add("PRIORITY_RIGHT_UNCERTAIN");
    if ((dto.roundaboutConfidence ?? 5) <= 2) codes.add("ROUNDABOUT_WRONG_LANE");
    if (categories.has("roundabouts")) codes.add("ROUNDABOUT_WRONG_LANE");
    if ((dto.laneChangeConfidence ?? 5) <= 2) codes.add("LANE_CHANGE_MIRROR");
    if (categories.has("lanes")) codes.add("LANE_CHANGE_MIRROR");
    if (categories.has("junctions")) codes.add("JUNCTION_OBSERVATION");
    if (categories.has("observation")) codes.add("OBS_MIRRORS");
    if (categories.has("vulnerable")) codes.add("VULNERABLE_CYCLIST");
    if (categories.has("merging")) codes.add("MERGING_SAFE_GAP");
    if (categories.has("distance")) codes.add("SPACE_FOLLOWING_DISTANCE");
    if (categories.has("control")) codes.add("CONTROL_SMOOTH_BRAKING");
    if (categories.has("manoeuvres")) codes.add("MANOEUVRE_PARKING");
    if (categories.has("signs")) codes.add("SIGNS_MISSED");
    const notes = (dto.notes ?? "").toLowerCase();
    if (notes.includes("cyclist") || notes.includes("fiets") || notes.includes("bike")) codes.add("OBS_CYCLIST");
    if (notes.includes("mirror") || notes.includes("spiegel")) codes.add("OBS_MIRRORS");
    if (notes.includes("blind")) codes.add("OBS_BLIND_SPOT");
    if (notes.includes("junction") || notes.includes("kruispunt")) codes.add("JUNCTION_OBSERVATION");
    const weaknesses = await tx.$queryRawUnsafe<Row[]>('SELECT w."id", w."code", w."skillId" FROM "Weakness" w WHERE w."code" = ANY($1::text[]) AND w."active" = true', [...codes]);
    const skillIds = new Set<string>();
    for (const weakness of weaknesses) {
      skillIds.add(weakness.skillId);
      await tx.$executeRawUnsafe('INSERT INTO "UserWeaknessHistory" ("id", "userId", "weaknessId", "occurrenceCount", "lastSeenAt", "lastSessionId") VALUES ($1,$2,$3,1,NOW(),$4) ON CONFLICT ("userId", "weaknessId") DO UPDATE SET "occurrenceCount" = "UserWeaknessHistory"."occurrenceCount" + 1, "lastSeenAt" = NOW(), "lastSessionId" = $4', randomUUID(), userId, weakness.id, sessionId);
    }
    for (const skillId of skillIds) await tx.$executeRawUnsafe('INSERT INTO "UserSkillProgress" ("id", "userId", "skillId", "practiceCount", "weaknessCount", "lastPractisedAt") VALUES ($1,$2,$3,1,$4,NOW()) ON CONFLICT ("userId", "skillId") DO UPDATE SET "practiceCount" = "UserSkillProgress"."practiceCount" + 1, "weaknessCount" = "UserSkillProgress"."weaknessCount" + $4, "lastPractisedAt" = NOW()', randomUUID(), userId, skillId, 1);
  }

  private sessionShape(row: Row) {
    return { id: row.id, routeId: row.routeId, startedAt: row.startedAt, completedAt: row.completedAt, completionKind: row.completionKind, durationSec: row.durationSec, completionPct: row.completionPct, notes: row.notes, route: { slug: row.slug, name: row.name, centreName: row.centreName }, reflection: { overallFeeling: row.overallFeeling, difficultyCategories: row.difficultyCategories ?? [], difficultyDetails: row.difficultyDetails ?? {}, instructorFeedback: row.instructorFeedback, instructorCategories: row.instructorCategories ?? [], instructorNotes: row.instructorNotes, speedCompliance: row.speedCompliance, rightOfWayConfidence: row.rightOfWayConfidence, roundaboutConfidence: row.roundaboutConfidence, laneChangeConfidence: row.laneChangeConfidence, observedSpeedKph: row.observedSpeedKph, speedLimitKph: row.speedLimitKph, flaggedSpeeding: row.flaggedSpeeding, missedRightOfWay: row.missedRightOfWay } };
  }

  private recommendations(reflection?: Row | null) {
    if (!reflection) return [{ skill: "Start with a reflection", message: "Complete your first practice session reflection to receive a personalized plan." }];
    const result: Array<{ skill: string; message: string }> = [];
    const categories = new Set<string>(reflection.difficultyCategories ?? []);
    const measuredSpeeding = reflection.observedSpeedKph !== null && reflection.speedLimitKph !== null && reflection.observedSpeedKph > reflection.speedLimitKph;
    if (reflection.flaggedSpeeding || measuredSpeeding || (reflection.speedCompliance ?? 5) <= 2) result.push({ skill: "Speed awareness", message: measuredSpeeding ? `You recorded ${reflection.observedSpeedKph} km/h in a ${reflection.speedLimitKph} km/h zone. Repeat an approved route and settle at the posted limit early.` : "Repeat an approved route with speed zones and focus on reading signs early and holding the posted limit." });
    if (reflection.missedRightOfWay || (reflection.rightOfWayConfidence ?? 5) <= 2) result.push({ skill: "Priority and right of way", message: "Review priority signs and practise slowing before junctions until the order of traffic is clear." });
    if ((reflection.roundaboutConfidence ?? 5) <= 2) result.push({ skill: "Roundabouts", message: "Choose an approved route with roundabouts and review the lane and exit warnings before driving." });
    if ((reflection.laneChangeConfidence ?? 5) <= 2) result.push({ skill: "Lane changes", message: "Practise mirror, signal and blind-spot checks before changing position." });
    if (categories.has("junctions")) result.push({ skill: "Junctions", message: "Repeat a route with junctions and practise scanning, positioning and approach speed early." });
    if (categories.has("observation")) result.push({ skill: "Observation", message: "Build a consistent mirror, blind-spot and forward-scan routine before each decision." });
    if (categories.has("vulnerable")) result.push({ skill: "Vulnerable road users", message: "Practise spotting cyclists and pedestrians early and leave them safe space." });
    if (categories.has("merging")) result.push({ skill: "Merging and overtaking", message: "Choose a safe gap, check mirrors and blind spots, then merge smoothly." });
    if (categories.has("distance")) result.push({ skill: "Distance and anticipation", message: "Look further ahead and create more time and space around changing traffic." });
    if (categories.has("control")) result.push({ skill: "Vehicle control", message: "Repeat calm starts, braking and steering so each action stays smooth and deliberate." });
    if (categories.has("manoeuvres")) result.push({ skill: "Manoeuvres", message: "Practise slow, controlled manoeuvres with all-round observation." });
    return result.length ? result : [{ skill: "Keep building consistency", message: "Your reflection looks positive. Try another approved route and aim for a complete, calm drive." }];
  }

  private focus(reflection?: Row | null) {
    const categories = new Set<string>(reflection?.difficultyCategories ?? []);
    const measuredSpeeding = reflection?.observedSpeedKph !== null && reflection?.observedSpeedKph !== undefined && reflection?.speedLimitKph !== null && reflection?.speedLimitKph !== undefined && reflection.observedSpeedKph > reflection.speedLimitKph;
    if (reflection?.flaggedSpeeding || measuredSpeeding || (reflection?.speedCompliance ?? 5) <= 2) return { skill: "Speed awareness", message: measuredSpeeding ? `You recorded ${reflection.observedSpeedKph} km/h in a ${reflection.speedLimitKph} km/h zone. Read the next limit early and settle before the sign.` : "Read the posted limit before each new section and settle at the limit early.", keywords: ["speed", "zone", "limit"] };
    if (reflection?.missedRightOfWay || (reflection?.rightOfWayConfidence ?? 5) <= 2) return { skill: "Priority and right of way", message: "Approach junctions ready to yield; identify the priority sign before committing.", keywords: ["priority", "yield", "right", "junction"] };
    if ((reflection?.roundaboutConfidence ?? 5) <= 2) return { skill: "Roundabouts", message: "Choose your lane before entry, check mirrors and signal the exit early.", keywords: ["roundabout", "lane", "exit"] };
    if ((reflection?.laneChangeConfidence ?? 5) <= 2) return { skill: "Lane changes", message: "Practise mirror, signal and blind-spot checks before changing position.", keywords: ["lane", "change", "mirror"] };
    if (categories.has("junctions")) return { skill: "Junctions", message: "Scan early, choose your position and settle your speed before each junction.", keywords: ["junction", "intersection", "priority"] };
    if (categories.has("observation")) return { skill: "Observation", message: "Use a consistent mirror, blind-spot and forward-scanning routine.", keywords: ["mirror", "observation", "blind"] };
    if (categories.has("vulnerable")) return { skill: "Vulnerable road users", message: "Scan early for cyclists and pedestrians and leave them safe space.", keywords: ["cyclist", "pedestrian", "vulnerable"] };
    if (categories.has("merging")) return { skill: "Merging and overtaking", message: "Check mirrors, find a safe gap and merge smoothly.", keywords: ["merge", "merging", "gap"] };
    if (categories.has("distance")) return { skill: "Distance and anticipation", message: "Look further ahead and create time and space around changing traffic.", keywords: ["distance", "space", "ahead"] };
    return { skill: "Calm consistency", message: "Keep the approved route, scan ahead and make each decision early and smoothly.", keywords: ["start", "junction", "lane"] };
  }

  private coachingMode(mode?: string) {
    const normalized = (mode ?? "COACH").toUpperCase();
    return normalized === "LIGHT" || normalized === "INTENSIVE" ? normalized : "COACH";
  }

  private audit(userId: string, action: string, entity: string, entityId: string) {
    return this.prisma.$executeRawUnsafe('INSERT INTO "AuditLog" ("id", "userId", "action", "entity", "entityId") VALUES ($1,$2,$3,$4,$5)', randomUUID(), userId, action, entity, entityId);
  }
}
