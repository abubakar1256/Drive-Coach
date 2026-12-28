import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, HttpException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { PreparationService } from "./preparation.service";
import { RouteAccessService } from "../routes/route-access.service";
import { DrivingRouteService } from "../routes/driving-route.service";
import { loopCandidates, simpleRoadCycles, cycleWaypoints, removeSharedAccessStem } from "../routes/practice-loop.service";
import { publishedRoutePolicy } from "../routes/published-route-policy";
import { rankPreparation, checkedPrivateSnapshot, type PrivateSnapshot } from "./personalization-policy";
import { hometownPlace } from "./belgian-places";
import { HometownGenerationDto, HometownReflectionDto, PrivateSessionDto } from "./dto/personalization.dto";
import { type PreparationLevel } from "./preparation-policy";
import { sameRoad, type NavigationLanguage } from "../routes/navigation-instructions";
import { createHash } from "node:crypto";
import { instructorPlan } from "./voice-instructor";
import { rejoinDrive, type RejoinDto } from "./rejoin";
import { recordObservation, finishStats, privateReport } from "./smart-report";
import { trackProgress } from "./practice-progress";
import { CreateTrackPointDto } from "./dto/track.dto";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import type { Prisma } from "@prisma/client";
import { featureMatch, fixedRoutes, checkedPoolForDrive, type ExtraDrive } from "./route-e-policy";

const MAX_REQUESTS = 8;
const COOLDOWN_MS = 5 * 60_000;
function input<T extends object>(type: new()=>T, data: T): T {
  const dto=plainToInstance(type,data);
  if(validateSync(dto,{whitelist:true,forbidNonWhitelisted:true}).length) throw new BadRequestException("Check the preparation request fields");
  return dto;
}
const asJson = (value: unknown) => value as Prisma.InputJsonValue;
const budgetValue = (key: string, maximum: number) => { const n=Number(process.env[key]); return Number.isSafeInteger(n)&&n>=MAX_REQUESTS&&n<=maximum?n:0; };

function routingBuckets(now:Date) {
  const day=now.toISOString().slice(0,10), month=day.slice(0,7);
  return [
    {bucket:"month:"+month,limit:budgetValue("HOMETOWN_MONTHLY_REQUEST_BUDGET",10000),reset:Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)},
    {bucket:"day:"+day,limit:budgetValue("HOMETOWN_DAILY_REQUEST_BUDGET",1000),reset:Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)}
  ];
}

async function cooldown(db:Prisma.TransactionClient,userId:string,now:Date) {
  const latest=await db.preparationGeneration.findFirst({
    where:{userId,createdAt:{gt:new Date(now.getTime()-COOLDOWN_MS)}},
    orderBy:{createdAt:"desc"},select:{createdAt:true},
  });
  return latest ? latest.createdAt.getTime()+COOLDOWN_MS : 0;
}

@Injectable()
export class PersonalizedPracticeService {
  constructor(private readonly prisma: PrismaService, private readonly preparation: PreparationService, private readonly access: RouteAccessService, private readonly driving: DrivingRouteService) {}

  async recommendations(userId: string, sourceCentreId?:string) {
    const profile=await this.preparation.get(userId, true);
    const centreId=sourceCentreId??profile.centreId;
    const routes=await this.prisma.route.findMany({where:{...publishedRoutePolicy,durationMin:{gte:23,lte:27},centre:{isPublished:true},...(centreId?{centreId}:{})},include:{centre:{select:{name:true,slug:true}},points:{orderBy:{sequence:"asc"}},preparationCoverage:true},orderBy:{id:"asc"},take:160});
    const ranked=rankPreparation(routes,profile.focus,profile.preferredLevel as PreparationLevel);
    const suggestions=[];
    for(const entry of ranked) {
      let unlocked=false;
      try { await this.access.requireAccess(userId,entry.route.id); unlocked=true; }
      catch(e) { if (!(e instanceof ForbiddenException || e instanceof NotFoundException)) throw e; }
      suggestions.push({id:entry.route.id,slug:entry.route.slug,name:entry.route.name,centreName:entry.route.centre.name,centreId:entry.route.centreId,durationMin:entry.route.durationMin,unlocked,score:unlocked?entry.score:0,matched:unlocked?entry.matched:[],levelMatched:unlocked&&entry.levelMatched,coverage:unlocked?entry.coverage:{status:"LOCKED"},reason:unlocked?entry.reason:"Current route access is required. A suggestion never starts or extends your trial.",href:`/routes/${entry.route.slug}`});
    }
    suggestions.sort((a,b)=>Number(b.unlocked)-Number(a.unlocked)||b.score-a.score||a.id.localeCompare(b.id));
    const history=await this.prisma.practiceSession.findMany({where:{userId},orderBy:{startedAt:"desc"},take:6,select:{id:true,completionKind:true,completedAt:true,route:{select:{name:true,slug:true}},routeSnapshot:true}});
    const past=history.map(s=>({id:s.id,name:s.route.name,slug:s.route.slug,status:s.completionKind,ended:Boolean(s.completedAt),version:(s.routeSnapshot as any)?.routeVersion??null,repeatAvailable:Boolean(s.completedAt&&(s.routeSnapshot as any)?.durationSec),reportHref:`/practice/${s.id}`}));
    const hometownAllowed=Boolean(profile.centreId&&(await this.access.centreAccess(userId,profile.centreId)).premium);
    return {ownerId:userId,selectedLevel:profile.preferredLevel,focus:profile.focus,reflectionTrends:profile.history??null,centreId:profile.centreId,routes:suggestions.slice(0,6),history:past,hometown:{allowed:hometownAllowed,configured:budgetValue("HOMETOWN_DAILY_REQUEST_BUDGET",1000)>0&&budgetValue("HOMETOWN_MONTHLY_REQUEST_BUDGET",10000)>0,maxRequests:MAX_REQUESTS},safety:"Recommendations are preparation suggestions, not ability scores, guaranteed feature coverage or official examiner itineraries. Unknown coverage stays unknown."};
  }

  private async requirePaid(userId: string, centreId: string) {
    const centre=await this.prisma.examCentre.findFirst({where:{id:centreId,isPublished:true},select:{id:true}});
    if(!centre) throw new ForbiddenException("Source centre is unavailable");
    if(!(await this.access.centreAccess(userId,centreId)).premium) throw new ForbiddenException("Hometown practice requires active Basic access for the selected source centre or Premium. A Free trial does not grant hometown generation.");
  }
  private async profileBinding(userId: string, dto: HometownGenerationDto) {
    if(dto.ownerId!==userId)throw new ConflictException("Account changed. Reload preparation.");
    const p=await this.preparation.get(userId, true);
    if(!p.saved||p.version!==dto.version||p.revision!==dto.revision||!p.centreId)throw new ConflictException("Save/reload a profile with a source exam centre before generating.");
    await this.requirePaid(userId,p.centreId);return p;
  }
  routingConfigured() {
    return Boolean(budgetValue("HOMETOWN_DAILY_REQUEST_BUDGET",1000) && budgetValue("HOMETOWN_MONTHLY_REQUEST_BUDGET",10000) && (process.env.MAPBOX_DIRECTIONS_TOKEN??process.env.NEXT_PUBLIC_MAPBOX_TOKEN));
  }
  // Read-only estimate. The locked reservation below remains authoritative.
  async routingWait(userId:string,now=new Date()) {
    if(!this.routingConfigured()) return null;
    const buckets=routingBuckets(now);
    const [until,usage]=await Promise.all([
      cooldown(this.prisma,userId,now),
      this.prisma.preparationRoutingBudget.findMany({where:{bucket:{in:buckets.map(b=>b.bucket)}}})
    ]);
    const full=buckets.find(b=>(usage.find(row=>row.bucket===b.bucket)?.reserved??0)+MAX_REQUESTS>b.limit);
    const remaining=Math.max(until,full?.reset??0)-now.getTime();
    return remaining>0 ? {reason:full?"allowance":"cooldown",remainingMs:remaining} : null;
  }
  private async reserveRequests(tx: Prisma.TransactionClient, now: Date, count: number) {
    for (const {bucket,limit} of routingBuckets(now)) {
      await tx.preparationRoutingBudget.upsert({where:{bucket},create:{bucket,reserved:0},update:{}});
      await tx.$queryRawUnsafe('SELECT "bucket" FROM "PreparationRoutingBudget" WHERE "bucket"=$1 FOR UPDATE',bucket);
      const used=await tx.preparationRoutingBudget.findUniqueOrThrow({where:{bucket}});
      if(used.reserved+count>limit)throw new HttpException("The approved routing allowance has been reserved. No paid expansion or extra search will run.",429);
      await tx.preparationRoutingBudget.update({where:{bucket},data:{reserved:{increment:count}}});
    }
  }
  async reserveRejoin(userId: string, destination: RejoinDto["destination"] = "rejoin") {
    if (!this.routingConfigured()) throw new ServiceUnavailableException("Routing allowance not configured");
    if (destination === "start") {
      return this.prisma.$transaction(tx => this.reserveRequests(tx,new Date(),1));
    }
    // Share the approved Directions budget with generation. One cooldown
    // per driver across sessions and API replicas. No GPS data in the key.
    const bucket = "rejoin:"+createHash("sha256").update(userId).digest("hex");
    await this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
      const now = new Date(), seconds = Math.floor(now.getTime()/1000);
      const last = await tx.preparationRoutingBudget.findUnique({where:{bucket}});
      if (last && seconds-last.reserved < 45) throw new HttpException("Rejoin already requested",429);
      await this.reserveRequests(tx,now,1);
      await tx.preparationRoutingBudget.upsert({where:{bucket},create:{bucket,reserved:seconds},update:{reserved:seconds}});
    });
  }

  async reserveRouting(userId:string, requestKey:string) {
    if(!this.routingConfigured())throw new ServiceUnavailableException("Private routing is not enabled within an approved provider allowance. No requests were made.");
    await this.prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
      const now=new Date();
      if(await cooldown(tx,userId,now))throw new HttpException("Please wait five minutes before another private route request.",429);
      await this.reserveRequests(tx, now, MAX_REQUESTS);
      await tx.preparationGeneration.create({data:{userId,requestKey}});
    });
  }
  async generate(userId: string, data: HometownGenerationDto, language: NavigationLanguage = "en") {
    const dto=input(HometownGenerationDto,data),profile=await this.profileBinding(userId,dto),place=hometownPlace(dto.placeId);
    if(!place)throw new BadRequestException("Select a Belgian town from the supplied list");
    const previous=await this.prisma.preparationGeneration.findUnique({where:{userId_requestKey:{userId,requestKey:dto.requestKey}}});
    if(previous) { if(previous.state==="SUCCEEDED"&&previous.resultId)return this.getRoute(userId,previous.resultId);throw new ConflictException("This request was already reserved. Reload its status; it will not spend provider requests again."); }
    await this.reserveRouting(userId,dto.requestKey);
    try {
      let best: PrivateSnapshot|null=null,calls=0;
      const anchor:[number,number]=[place.longitude,place.latitude];
      // Four search shapes, each at most one final snapped-point validation.
      for(const candidate of loopCandidates(place.latitude,place.longitude,0,[1800,2700,3600,4500])) {
        if(calls>=MAX_REQUESTS)break;
        const raw=await this.driving.evaluate(candidate,1000);calls++;
        if(raw.issues.some(i=>["ROUTING_NOT_CONFIGURED","ROUTING_UNAVAILABLE"].includes(i)))break;
        if(!raw.snappedPoints||raw.coordinates.length<4)continue;
        const cycles=raw.valid?[]:simpleRoadCycles(raw.coordinates);
        const points=cycles.length?cycleWaypoints(cycles[0],anchor):removeSharedAccessStem(raw.coordinates,raw.snappedPoints);
        if(calls>=MAX_REQUESTS)break;
        const checked=await this.driving.evaluate(points,50,language);calls++;
        const snapshot=checkedPrivateSnapshot(checked,points,anchor);
        if(!snapshot)continue;
        const score=(s:PrivateSnapshot)=>profile.focus.items.filter(i=>s.observedFeatures.includes(i.code)).length;
        if(!best||score(snapshot)>score(best))best=snapshot;
        if(score(snapshot)>0||!profile.focus.items.length)break;
      }
      if(!best)throw new BadRequestException("No safe, connected 23–27 minute loop passed the bounded search. Nothing was fabricated or published. Try later or discuss another town with your instructor.");
      await this.profileBinding(userId,dto); // A purchase/profile can change while the provider is running.
      const saved=await this.prisma.$transaction(async tx=>{
        await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
        const current=await tx.preparationProfile.findUnique({where:{userId}});
        if(current?.revision!==profile.revision)throw new ConflictException("Preparation changed during generation. No private route was saved.");
        const route=await tx.hometownRoute.create({data:{userId,sourceCentreId:profile.centreId!,placeId:place.id,placeName:place.name,level:profile.preferredLevel,focusCodes:profile.focus.items.map(i=>i.code),snapshot:asJson(best),expiresAt:new Date(Date.now()+30*86400_000)}});
        await tx.preparationGeneration.update({where:{userId_requestKey:{userId,requestKey:dto.requestKey}},data:{state:"SUCCEEDED",resultId:route.id}});
        await tx.auditLog.create({data:{userId,action:"PRIVATE_HOMETOWN_GENERATED",entity:"HometownRoute",entityId:route.id,metadata:{boundedRequests:calls,routePublished:false}}});
        return route;
      });
      return this.getRoute(userId,saved.id);
    }catch(e){await this.prisma.preparationGeneration.updateMany({where:{userId,requestKey:dto.requestKey,state:"PENDING"},data:{state:"FAILED"}});throw e;}
  }
  async list(userId: string) {
    const rows=await this.prisma.hometownRoute.findMany({where:{userId},orderBy:{createdAt:"desc"},take:20,select:{id:true,placeName:true,createdAt:true,expiresAt:true,level:true,
      sessions:{where:{userId,completedAt:{not:null}},orderBy:{startedAt:"desc"},take:10,select:{id:true,startedAt:true}}}});
    return {ownerId:userId,routes:rows};
  }
  async getRoute(userId: string,id: string) {
    const row=await this.prisma.hometownRoute.findFirst({where:{id,userId}});
    if(!row)throw new NotFoundException("Private route not found");
    await this.requirePaid(userId,row.sourceCentreId);
    if(row.expiresAt<=new Date())throw new ForbiddenException("This private route needs a fresh driving check after 30 days. Its history is preserved.");
    const sessions=await this.prisma.hometownSession.findMany({where:{userId,routeId:id},orderBy:{startedAt:"desc"},take:10,select:{id:true,startedAt:true,completedAt:true,completionPct:true,completionKind:true,reflection:true}});
    const snapshot=row.snapshot as unknown as PrivateSnapshot | ExtraDrive;
    if(snapshot.source==="PRIVATE_ROUTE_E") {
      const centre=await this.prisma.examCentre.findFirst({where:{id:row.sourceCentreId,slug:snapshot.centreSlug,isPublished:true},include:{departure:true,officialPassagePoints:true,routes:fixedRoutes}});
      if(!centre || !checkedPoolForDrive(centre,snapshot)) throw new ForbiddenException("Route E needs a fresh source check. Choose another version at the centre.");
      const {departure, passages, selection, pathHash, series, practiceSource, ...visible}=snapshot;
      return {id:row.id,ownerId:userId,placeName:row.placeName,level:row.level,createdAt:row.createdAt,expiresAt:row.expiresAt,
        snapshot:{...visible,passages:practiceSource ? [] : passages.map(({sequence,junction,longitude,latitude})=>({
          sequence,junction,pointIndex:visible.points.findIndex(([x,y])=>x===longitude && y===latitude)
        }))},focusCodes:row.focusCodes,
        matchedFocus:row.focusCodes.filter(c=>featureMatch(c,snapshot.observedFeatures)),unknownFocus:row.focusCodes.filter(c=>!featureMatch(c,snapshot.observedFeatures)),sessions,
        label:practiceSource ? "Route E · Personalized road practice" : "Route E · Personal practice with reviewed passage points",
        evidence:practiceSource ? "Based on published practice routes. The meeting point may differ from the exam entrance." : "Mapbox reports manoeuvres. These points are not a guaranteed exam itinerary or places to stop.",attribution:"Road routing © Mapbox."};
    }
    return {id:row.id,ownerId:userId,placeName:row.placeName,level:row.level,createdAt:row.createdAt,expiresAt:row.expiresAt,snapshot,focusCodes:row.focusCodes,matchedFocus:row.focusCodes.filter(c=>snapshot.observedFeatures.includes(c)),unknownFocus:row.focusCodes.filter(c=>!snapshot.observedFeatures.includes(c)),sessions,label:"Private hometown road-network practice · not an official exam route",evidence:"Road features are provider-reported manoeuvres, not instructor-reviewed hazards or current signs. A town marker is not a safe stopping place. Inspect the start while parked.",attribution:"Town data © GeoNames, CC BY 4.0. Road routing: Mapbox."};
  }
  async remove(userId: string,id: string, data: PrivateSessionDto) {
    const dto=input(PrivateSessionDto,data);if(dto.ownerId!==userId)throw new ConflictException("Account changed");
    // Deletion stays available after entitlement/route expiry.
    const removed=await this.prisma.hometownRoute.deleteMany({where:{id,userId}});
    if(!removed.count)throw new NotFoundException("Private route not found");
    return {deleted:true};
  }
  async start(userId:string,id:string,data:PrivateSessionDto) {
    const dto=input(PrivateSessionDto,data);if(dto.ownerId!==userId)throw new ConflictException("Account changed");
    await this.getRoute(userId,id);
    return this.prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
      const active=await tx.hometownSession.findFirst({where:{userId,routeId:id,completedAt:null}});
      const session=active??await tx.hometownSession.create({data:{userId,routeId:id}});
      const {reportStats,...visible}=session;
      return visible;
    });
  }
  async navigation(userId: string, id: string, language: NavigationLanguage) {
    const session = await this.prisma.hometownSession.findFirst({ where: { id, userId, completedAt: null } });
    if (!session) throw new NotFoundException("Active private session required");
    // Reuse all owner, entitlement, source and expiration checks.
    const route = await this.getRoute(userId, session.routeId);
    const snap = route.snapshot;
    let navigation = snap.navigation;
    if (!navigation || navigation.language !== language) {
      // Older saved routes or a changed language may require a single lookup.
      // Never overwrite the saved road, or direct a driver along a different one.
      if (!this.routingConfigured()) throw new ServiceUnavailableException("Private routing unavailable");
      const points = snap.points.map(([longitude, latitude], i) => ({ longitude, latitude, bearing: snap.bearings?.[i] }));
      const result = await this.driving.evaluate(points, 50, language, () =>
        this.prisma.$transaction(tx => this.reserveRequests(tx, new Date(), 1)));
      if (!result.navigation || !sameRoad(snap.geometry, result.coordinates) ||
          result.issues.some(i => !["UNDER_23_MINUTES","OVER_27_MINUTES"].includes(i))) {
        throw new ConflictException("No matching directions for this saved drive");
      }
      navigation = result.navigation;
    }
    return { navigation, geometry: snap.geometry, progressM: session.progressM, durationSec: snap.durationSec,
      started: session.visitedPoints > 0 || session.progressM > 0,
      instructor:instructorPlan(navigation,snap.geometry,route.focusCodes) };
  }

  async rejoin(userId: string, id: string, fix: RejoinDto, language: NavigationLanguage) {
    const session = await this.prisma.hometownSession.findFirst({where:{id,userId,completedAt:null}});
    if (!session) throw new NotFoundException("Active private practice required");
    const { snapshot } = await this.getRoute(userId,session.routeId);
    return rejoinDrive(snapshot,session.progressM,session.visitedPoints,fix,language,()=>this.reserveRejoin(userId,fix.destination));
  }
  async track(userId:string,id:string,data:CreateTrackPointDto) {
    const dto=input(CreateTrackPointDto,data);
    const session=await this.prisma.hometownSession.findFirst({where:{id,userId},include:{route:true}});
    if(!session)throw new NotFoundException("Private session not found");
    await this.requirePaid(userId,session.route.sourceCentreId);
    if(session.route.expiresAt<=new Date())throw new ForbiddenException("Private route needs a fresh check");
    return this.prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT "id" FROM "HometownSession" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE',id,userId);
      const current=await tx.hometownSession.findFirstOrThrow({where:{id,userId}});
      if(current.completedAt)throw new BadRequestException("Private practice has ended");
      const now=new Date(),age=dto.recordedAt?now.getTime()-Date.parse(dto.recordedAt):0;
      if(age>60000||age< -15000)return {accepted:false,reason:"STALE_GPS"};
      // Throttle all observations, but keep progress relative to the last accepted fix.
      const lastObservation=(current.reportStats as {lastObservedAt?:number}|null)?.lastObservedAt??current.lastSampleAt?.getTime();
      if(lastObservation && now.getTime()-lastObservation<1000)return {accepted:false,reason:"GPS_THROTTLED"};
      const snapshot=session.route.snapshot as unknown as PrivateSnapshot | ExtraDrive;
      const result=trackProgress(snapshot,current.progressM,current.visitedPoints,[dto.longitude,dto.latitude],dto.accuracyM,current.lastSampleAt?(now.getTime()-current.lastSampleAt.getTime())/1000:1);
      if (result.reason === "AWAITING_START") return result;
      const stats=recordObservation(snapshot,current.reportStats,{
        longitude:dto.longitude,latitude:dto.latitude,accuracyM:dto.accuracyM??null,recordedAt:now.getTime()
      });
      if(!result.accepted) {
        // Count time away from the road without crediting route progress.
        await tx.hometownSession.update({where:{id},data:{reportStats:asJson(stats)}});
        return result;
      }
      const completionPct=Math.max(current.completionPct,Math.min(99,Math.floor(result.progressM/snapshot.distanceM*100)));
      await tx.hometownSession.update({where:{id},data:{progressM:result.progressM,visitedPoints:result.visited,completionPct,lastSampleAt:now,reportStats:asJson(stats)}});
      return {accepted:true,completionPct,visitedPoints:result.visited};
    });
  }
  async end(userId:string,id:string,data:PrivateSessionDto) {
    const dto=input(PrivateSessionDto,data);if(dto.ownerId!==userId)throw new ConflictException("Account changed");
    return this.prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT "id" FROM "HometownSession" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE',id,userId);
      const s=await tx.hometownSession.findFirst({where:{id,userId},include:{route:true}});if(!s)throw new NotFoundException("Private session not found");if(s.completedAt){const {route,reportStats,...ended}=s;return ended;}
      const snap=s.route.snapshot as unknown as PrivateSnapshot | ExtraDrive,finished=s.visitedPoints>=snap.points.length&&s.progressM>=snap.distanceM*.95;
      const stats=finishStats(s.reportStats);
      const {reportStats,...ended}=await tx.hometownSession.update({where:{id},data:{
        completedAt:new Date(),completionPct:finished?100:s.completionPct,completionKind:finished?"COMPLETED":"ENDED",
        ...(stats?{reportStats:asJson(stats)}:{})
      }});
      // Never return the included route snapshot from this history/end endpoint.
      return ended;
    });
  }
  async report(userId:string,id:string) {
    const session=await this.prisma.hometownSession.findFirst({
      where:{id,userId,completedAt:{not:null}},
      select:{id:true,startedAt:true,completedAt:true,completionPct:true,completionKind:true,reflection:true,reportStats:true}
    });
    if(!session?.completedAt)throw new NotFoundException("Ended private session not found");
    return privateReport({...session,completedAt:session.completedAt});
  }
  async reflect(userId:string,id:string,data:HometownReflectionDto) {
    const dto=input(HometownReflectionDto,data);if(dto.ownerId!==userId)throw new ConflictException("Account changed");
    const s=await this.prisma.hometownSession.findFirst({where:{id,userId,completedAt:{not:null}}});if(!s)throw new NotFoundException("Ended private session not found");
    const improvedCategories=dto.improvedCategories??[];
    if(improvedCategories.length && (s.completionKind!=="COMPLETED" ||
      improvedCategories.some(code=>dto.difficultyCategories.includes(code)||dto.instructorCategories.includes(code)))) {
      throw new BadRequestException("Select improvements only for a completed drive and separate them from difficulties.");
    }
    const reflectedAt=new Date();
    await this.prisma.hometownSession.update({where:{id},data:{reflectedAt,reflection:asJson({improvedCategories,difficultyCategories:dto.difficultyCategories,instructorCategories:dto.instructorCategories,instructorFeedback:dto.instructorCategories.length>0 || !!dto.instructorNotes?.trim(),
      overallFeeling:dto.overallFeeling??null,instructorNotes:dto.instructorNotes?.trim()||null,savedAt:reflectedAt.toISOString()})}});
    return {saved:true};
  }
}
