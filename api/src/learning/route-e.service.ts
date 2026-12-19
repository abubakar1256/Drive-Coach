import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { publishedRouteOrder, publishedRoutePolicy } from "../routes/published-route-policy";
import { RouteAccessService } from "../routes/route-access.service";
import { DrivingRouteService } from "../routes/driving-route.service";
import { coordinate, orderedCoverageIssues } from "../routes/foundation-quality";
import { PersonalizedPracticeService } from "./personalized-practice.service";
import { checkedPrivateSnapshot, coverageFingerprint } from "./personalization-policy";
import { RouteEGenerationDto, SeriesReflectionDto } from "./dto/personalization.dto";
import { reportedObservations } from "./reflection-trends";
import { pointAnswers } from "./point-reflections";
import { candidates, checkedPoolForDrive, digest, matchScore, pathHash, reviewedPool, selectionKey, validFocus, type ExtraDrive } from "./route-e-policy";

function validate<T extends SeriesReflectionDto|RouteEGenerationDto>(type:new()=>T,userId:string,body:T) {
  const dto=plainToInstance(type,body);
  if(!dto || validateSync(dto,{whitelist:true,forbidNonWhitelisted:true}).length) throw new BadRequestException("Check the reflection or route request.");
  if(dto.ownerId!==userId) throw new ConflictException("Account changed. Reload the centre.");
  return dto;
}
const privateKey=(id:string)=>"route-e:"+id;

@Injectable()
export class RouteEService {
  constructor(private db:PrismaService,private access:RouteAccessService,private driving:DrivingRouteService,private practice:PersonalizedPracticeService) {}

  private async context(userId:string,slug:string,db:Prisma.TransactionClient=this.db) {
    const centre=await db.examCentre.findFirst({where:{slug,isPublished:true},include:{
      departure:true,officialPassagePoints:true,
      routes:{where:publishedRoutePolicy,orderBy:publishedRouteOrder,take:4,include:{points:{orderBy:{sequence:"asc"}}}},
    }});
    if(!centre) throw new NotFoundException("Centre not found");
    if(!(await this.access.centreAccess(userId,centre.id)).premium) throw new ForbiddenException("Route E requires Basic for this centre or Premium.");
    // Prefer a fully reviewed drive even if the learner skipped an older report.
    // Keep the first qualifying finish stable across further repeats.
    const steps=await Promise.all(centre.routes.map(async (route,i)=>{
      const fingerprint=coverageFingerprint(route);
      const where={userId,routeId:route.id,completionKind:"COMPLETED",completedAt:{not:null},routeSnapshot:{path:["routeFingerprint"],equals:fingerprint}};
      const find=(reviewed:boolean)=>db.practiceSession.findFirst({
        where:reviewed?{...where,AND:[{routeSnapshot:{path:["pointsReviewed"],equals:true}}]}:where,
        orderBy:[{completedAt:"asc"},{id:"asc"}],select:{id:true,startedAt:true,completedAt:true,visitedPoints:true,routeSnapshot:true,reflection:true}
      });
      const session=await find(true)??await find(false);
      const snap=session?.routeSnapshot as Record<string,any>|null;
      const skills=new Set<string>();
      if(session?.completedAt) {
        const reflection=session.reflection;
        if(reflection && reflection.userId===userId){
          const normalize=(items:string[])=>items.map(k=>k==="distance"?"space":k==="manoeuvres"?"parking":k);
          const data={...reflection,difficultyCategories:normalize(reflection.difficultyCategories),instructorCategories:normalize(reflection.instructorCategories)};
          for(const o of reportedObservations(session.id,session.startedAt,reflection.updatedAt,data)) o.difficulties.forEach(k=>skills.add(k));
        }
        if(snap?.coachingReview) for(const o of reportedObservations(session.id,session.startedAt,snap.coachingReview.savedAt,snap.coachingReview,true)) o.difficulties.forEach(k=>skills.add(k));
      }
      const total=route.points.length;
      const answers=pointAnswers(snap?.pointReflections,session?.visitedPoints??0,total);
      answers.forEach(a=>a.skills.forEach(skill=>skills.add(skill)));
      return {session,snap,fingerprint,answers,summary:{letter:"ABCD"[i],slug:route.slug,done:!!session?.completedAt,
        sessionId:session?.id??null,total,answered:answers.length,skills:[...skills]}};
    }));
    const complete=steps.length===4 && steps.every(s=>s.summary.done);
    const series=digest(steps.map(s=>[s.fingerprint,s.session?.id]));
    const last=steps.slice().sort((a,b)=>(b.session?.completedAt?.getTime()??0)-(a.session?.completedAt?.getTime()??0))[0];
    const reviewed=complete && steps.every(s=>s.summary.total>0 && s.summary.answered===s.summary.total);
    const lastAnswer=Math.max(...steps.map(s=>Date.parse(s.snap?.lastPointReviewAt??"")||0));
    const override=last?.snap?.seriesReflection;
    const review=reviewed && override?.series===series && Date.parse(override.savedAt)>=lastAnswer ? override : null;
    const pool=reviewedPool(slug,centre.departure,centre.officialPassagePoints);
    const saved=complete ? await db.hometownRoute.findMany({where:{userId,sourceCentreId:centre.id,placeId:privateKey(centre.id)},orderBy:{createdAt:"desc"},take:12,select:{id:true,expiresAt:true,snapshot:true}}) : [];
    const history=saved.map(row=>row.snapshot as unknown as ExtraDrive).filter(s=>s.source==="PRIVATE_ROUTE_E");
    const latest=saved.find(r=>r.expiresAt>new Date() && (r.snapshot as unknown as ExtraDrive).series===series && checkedPoolForDrive(centre,r.snapshot as unknown as ExtraDrive));
    const feedback=complete ? await db.hometownSession.findFirst({where:{userId,completedAt:{not:null},reflectedAt:{not:null},route:{placeId:privateKey(centre.id),sourceCentreId:centre.id,snapshot:{path:["series"],equals:series}}},orderBy:{reflectedAt:"desc"},select:{reflection:true,reflectedAt:true}}) : null;
    const recent=feedback?.reflection as {difficultyCategories:string[];instructorCategories:string[]}|null;
    const extra=recent ? validFocus([...recent.difficultyCategories,...recent.instructorCategories]) : [];
    const counts=new Map<string,number>();
    for(const {answers} of steps) for(const answer of answers)
      for(const skill of answer.skills) counts.set(skill,(counts.get(skill)??0)+1);
    const suggested=validFocus(steps.flatMap(s=>s.summary.skills))
      .sort((a,b)=>(counts.get(b)??0)-(counts.get(a)??0));
    const focus=review ? validFocus(review.focus) : suggested;
    if(reviewed && feedback?.reflectedAt && (!review || feedback.reflectedAt.getTime()>Date.parse(review.savedAt))) {
      focus.unshift(...extra.filter(code=>!focus.includes(code)));
    }
    const status={ownerId:userId,series,steps:steps.map(s=>s.summary),complete,reviewed,focus,extra,
      configured:this.practice.routingConfigured(),pointCount:pool?.points.length??0,latestId:latest?.id??null};
    return {centre,pool,steps,last,history,status};
  }

  async status(userId:string,slug:string) {
    const {status}=await this.context(userId,slug);
    return {...status,wait:status.complete ? await this.practice.routingWait(userId) : null};
  }

  async reflect(userId:string,slug:string,body:SeriesReflectionDto) {
    const dto=validate(SeriesReflectionDto,userId,body);
    await this.db.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
      const {last,status}=await this.context(userId,slug,tx);
      if(!status.complete || status.series!==dto.series || !last.session) throw new ConflictException("Complete all four current routes before reviewing.");
      if(!status.reviewed) throw new ConflictException("Review every numbered point on A–D first.");
      const id=last.session.id;
      await tx.$queryRawUnsafe('SELECT "id" FROM "PracticeSession" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE',id,userId);
      const row=await tx.practiceSession.findFirstOrThrow({where:{id,userId,completionKind:"COMPLETED"},select:{routeSnapshot:true}});
      const seriesReflection={series:status.series,focus:dto.focus,savedAt:new Date().toISOString()};
      await tx.practiceSession.update({where:{id},data:{routeSnapshot:{...row.routeSnapshot as Prisma.InputJsonObject,seriesReflection}}});
      await tx.auditLog.create({data:{userId,entity:"PracticeSession",entityId:id,action:"SERIES_REFLECTION_SAVED"}});
    });
    return this.status(userId,slug);
  }

  async generate(userId:string,slug:string,body:RouteEGenerationDto) {
    const dto=validate(RouteEGenerationDto,userId,body);
    const {centre,pool,steps,history,status}=await this.context(userId,slug);
    if(!status.reviewed || status.series!==dto.series) throw new ConflictException("Finish routes A–D and save your self-reflection for every point first.");
    if(!pool || pool.points.length<2) throw new ConflictException("Reviewed departure and passage points required.");
    const requestKey=privateKey(centre.id)+":"+dto.requestKey;
    const key={userId_requestKey:{userId,requestKey}};
    const previous=await this.db.preparationGeneration.findUnique({where:key});
    if(previous){
      if(previous.state==="SUCCEEDED" && previous.resultId) return this.practice.getRoute(userId,previous.resultId);
      throw new ConflictException("Already requested. Refresh to check your latest Route E.");
    }
    const templates=centre.routes.map(r=>r.points.map(({latitude,longitude,bearing})=>({latitude,longitude,bearing})));
    // The reviewed departure may differ from the older A–D meeting point.
    // In that case also consider the centre's source-linked driving controls.
    const linked=await this.db.route.findMany({where:{centreId:centre.id,...publishedRoutePolicy,foundation:{path:["kind"],equals:"PUBLISHED_PASSAGE_PRACTICE"},
      id:{notIn:centre.routes.map(r=>r.id)}},take:8,orderBy:publishedRouteOrder,
      select:{points:{orderBy:{sequence:"asc"},select:{latitude:true,longitude:true,bearing:true}}}});
    templates.push(...linked.map(r=>r.points));
    const choices=candidates(pool.departure,pool.points,templates,history,status.focus);
    if(!choices.length) throw new ConflictException("No different passage combination available at this centre.");
    const seen=new Set(history.map(h=>h.pathHash));
    for(const step of steps) if(step.snap?.geometry) seen.add(pathHash(step.snap.geometry));
    await this.practice.reserveRouting(userId,requestKey);
    try {
      let best:ExtraDrive|undefined,calls=0;
      for(const option of choices.slice(0,8)) {
        const {anchors,passages}=option;
        const result=await this.driving.evaluate(anchors);
        calls++;
        if(result.issues.some(i=>i==="ROUTING_UNAVAILABLE" || i==="ROUTING_NOT_CONFIGURED")) break;
        const checked=checkedPrivateSnapshot(result,anchors,coordinate(pool.departure));
        if(!checked || orderedCoverageIssues(checked.geometry,anchors).length) continue;
        const hash=pathHash(checked.geometry);
        if(seen.has(hash)) continue;
        const drive:ExtraDrive={...checked,source:"PRIVATE_ROUTE_E",series:status.series,centreSlug:slug,departure:pool.departure,
          passages,selection:selectionKey(passages),pathHash:hash};
        if(!best || matchScore(drive,status.focus)>matchScore(best,status.focus)) best=drive;
        if(status.focus.every(c=>!["roundabouts","junctions","lanes"].includes(c)||best!.observedFeatures.includes(c))) break;
      }
      if(!best) throw new BadRequestException("No different 23–27 minute drive passed the road checks. Your saved routes are unchanged.");
      const chosen=best;
      const id=await this.db.$transaction(async tx=>{
        await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE',userId);
        const current=await this.context(userId,slug,tx);
        if(!current.status.reviewed || current.status.series!==status.series || digest(current.status.focus)!==digest(status.focus)
          || !checkedPoolForDrive(current.centre,chosen) || current.history.some(h=>h.pathHash===chosen.pathHash))
          throw new ConflictException("Practice or source changed. Reload your centre.");
        const profile=await tx.preparationProfile.findUnique({where:{userId},select:{preferredLevel:true}});
        const route=await tx.hometownRoute.create({data:{userId,sourceCentreId:centre.id,placeId:privateKey(centre.id),
          placeName:centre.name+" · Route E",level:profile?.preferredLevel??"BEGINNER",focusCodes:status.focus,
          snapshot:chosen as unknown as Prisma.InputJsonValue,expiresAt:new Date(Date.now()+30*86400_000)}});
        await tx.preparationGeneration.update({where:key,data:{state:"SUCCEEDED",resultId:route.id}});
        await tx.auditLog.create({data:{userId,action:"PRIVATE_ROUTE_E_GENERATED",entity:"HometownRoute",entityId:route.id,metadata:{boundedRequests:calls}}});
        return route.id;
      });
      return await this.practice.getRoute(userId,id);
    } catch(error) {
      await this.db.preparationGeneration.updateMany({where:{userId,requestKey,state:"PENDING"},data:{state:"FAILED"}});
      throw error;
    }
  }
}
