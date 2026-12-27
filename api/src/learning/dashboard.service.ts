import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { RouteAccessService } from "../routes/route-access.service";
import { publishedRoutePolicy } from "../routes/published-route-policy";
import { coverageFingerprint } from "./personalization-policy";
import { fixedRoutes } from "./route-e-policy";
import { PreparationService } from "./preparation.service";
import { PersonalizedPracticeService } from "./personalized-practice.service";

const dayFormat = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Brussels"});
export const belgianDate = (time:Date) => dayFormat.format(time);
type Day = {date:string; completed:number; ended:number};
export function calendarWeek(today:string, rows:Day[]) {
  const midnight=Date.parse(today+"T00:00:00Z");
  return Array.from({length:7},(_,i)=>{
    const date=new Date(midnight-(6-i)*86400000).toISOString().slice(0,10);
    return rows.find(row=>row.date===date)??{date,completed:0,ended:0};
  });
}

@Injectable()
export class DashboardService {
  constructor(private db:PrismaService, private access:RouteAccessService,
    private privateRoutes:PersonalizedPracticeService, private preparation:PreparationService) {}

  async overview(userId:string, now=new Date()) {
    const today=belgianDate(now);
    const [profile,activity,trend,resume,previous]=await Promise.all([
      this.db.preparationProfile.findUnique({where:{userId},select:{preferredName:true,centreId:true}}),
      this.activity(userId,today,now),
      this.preparation.history(userId,"BEGINNER",now),
      this.resume(userId,now),
      this.db.practiceSession.findFirst({where:{userId,route:{...publishedRoutePolicy,centre:{isPublished:true}}},
        orderBy:{startedAt:"desc"},select:{route:{select:{centreId:true}}}})
    ]);
    const centreId=profile?.centreId??resume?.centreId??previous?.route.centreId;
    const centre=centreId ? await this.fixedProgress(userId,centreId) : null;
    const skills=trend.skills.filter(s=>s.recentDifficultySessions>0)
      .sort((a,b)=>b.recentDifficultySessions-a.recentDifficultySessions).slice(0,3)
      .map(s=>({code:s.code,count:s.recentDifficultySessions,instructor:s.difficultyBasis.includes("INSTRUCTOR_REPORTED")}));
    return {today, preferredName:profile?.preferredName??null,centre,selected:!!profile?.centreId,
      resume,activity,skills,assessed:trend.recentSessionCount};
  }

  private async fixedProgress(userId:string,id:string) {
    const centre=await this.db.examCentre.findFirst({where:{id,isPublished:true},
      select:{name:true,slug:true,routes:fixedRoutes}});
    if(!centre)return null;
    const routes=await Promise.all(centre.routes.map(async (route,index)=>{
      const where={userId,routeId:route.id,completionKind:"COMPLETED",completedAt:{not:null},
        routeSnapshot:{path:["routeFingerprint"],equals:coverageFingerprint(route)}};
      const find=(reviewed:boolean)=>this.db.practiceSession.findFirst({
        where:reviewed?{...where,reflection:{is:{userId}}}:where,
        orderBy:[{completedAt:"asc"},{id:"asc"}],select:{id:true}
      });
      const reflected=await find(true);
      const done=reflected??await find(false);
      return {label:"Route "+"ABCD"[index],slug:route.slug,reportId:done?.id??null,reflected:!!reflected};
    }));
    return {name:centre.name,slug:centre.slug,routes};
  }

  private async activity(userId:string,today:string,now:Date) {
    // Prisma stores these timestamps as UTC without a time zone. Bucket by Belgian
    // completion date, including the daylight saving transitions.
    const since=new Date(Date.parse(today+"T00:00:00Z")-7*86400000);
    const days=await this.db.$queryRaw<Day[]>`
      SELECT to_char("completedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Brussels','YYYY-MM-DD') AS date,
        COUNT(*) FILTER (WHERE "completionKind"='COMPLETED')::int AS completed,
        COUNT(*)::int AS ended
      FROM (
        SELECT "completedAt","completionKind" FROM "PracticeSession"
          WHERE "userId"=${userId} AND "completedAt" BETWEEN ${since} AND ${now}
        UNION ALL
        SELECT "completedAt","completionKind" FROM "HometownSession"
          WHERE "userId"=${userId} AND "completedAt" BETWEEN ${since} AND ${now}
      ) drives GROUP BY 1`;
    return calendarWeek(today,days);
  }

  private async resume(userId:string,now:Date) {
    const [standard,personal]=await Promise.all([
      this.db.practiceSession.findMany({
        where:{userId,completedAt:null,route:{...publishedRoutePolicy,centre:{isPublished:true}}},
        orderBy:{startedAt:"desc"},take:8,
        select:{routeId:true,startedAt:true,completionPct:true,route:{select:{centreId:true,name:true,slug:true,centre:{select:{name:true}}}},id:true}
      }),
      this.db.hometownSession.findMany({
        where:{userId,completedAt:null,route:{userId,expiresAt:{gt:now}}},
        orderBy:{startedAt:"desc"},take:8,
        select:{routeId:true,startedAt:true,completionPct:true,route:{select:{sourceCentreId:true,placeName:true}},id:true}
      })
    ]);
    for(const session of [...standard,...personal].sort((a,b)=>+b.startedAt-+a.startedAt)){
      const route=session.route;
      try {
        if("placeName" in route){
          const checked=await this.privateRoutes.getRoute(userId,session.routeId);
          if(!checked.sessions.some(s=>s.id===session.id&&!s.completedAt))continue;
          return {centreId:route.sourceCentreId,title:route.placeName,progress:session.completionPct,
            href:"/hometown/"+encodeURIComponent(session.routeId)};
        }
        const grant=await this.access.requireAccess(userId,session.routeId);
        const points=await this.db.routePoint.findMany({where:{routeId:session.routeId},orderBy:{sequence:"asc"}});
        const current=await this.db.practiceSession.findFirst({where:{id:session.id,userId,completedAt:null,
          routeSnapshot:{path:["routeFingerprint"],equals:coverageFingerprint({...grant.route,points})}},select:{id:true}});
        if(current)return {centreId:route.centreId,title:route.centre.name+" · "+route.name,
          progress:session.completionPct,href:"/routes/"+encodeURIComponent(route.slug)};
      } catch(error) {
        if(!(error instanceof ForbiddenException || error instanceof NotFoundException))throw error;
      }
    }
    return null;
  }
}
