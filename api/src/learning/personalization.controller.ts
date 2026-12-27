import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthenticatedRequest } from "../auth/auth.guard";
import { PersonalizedPracticeService } from "./personalized-practice.service";
import { HometownGenerationDto, HometownReflectionDto, PrivateSessionDto, RouteEGenerationDto, SeriesReflectionDto } from "./dto/personalization.dto";
import { RouteEService } from "./route-e.service";
import { RejoinDto } from "./rejoin";
import { CreateTrackPointDto } from "./dto/track.dto";
import { searchHometowns } from "./belgian-places";

@Controller("me/preparation")
@UseGuards(JwtAuthGuard)
export class PersonalizationController {
  constructor(private readonly practice: PersonalizedPracticeService, private readonly extra: RouteEService) {}
  @Get("centres/:slug/route-e") @Header("Cache-Control","private, no-store")
  series(@Req() r:AuthenticatedRequest,@Param("slug") slug:string) {return this.extra.status(r.user.sub,slug);}
  @Post("centres/:slug/route-e/reflection") @Header("Cache-Control","private, no-store")
  seriesReview(@Req() r:AuthenticatedRequest,@Param("slug") slug:string,@Body() d:SeriesReflectionDto) {return this.extra.reflect(r.user.sub,slug,d);}
  @Post("centres/:slug/route-e") @Header("Cache-Control","private, no-store")
  routeE(@Req() r:AuthenticatedRequest,@Param("slug") slug:string,@Body() d:RouteEGenerationDto,@Query("language") lang?:string) {return this.extra.generate(r.user.sub,slug,d,lang==="nl"?"nl":"en");}
  @Get("recommendations") @Header("Cache-Control","private, no-store")
  recommendations(@Req() r:AuthenticatedRequest) { return this.practice.recommendations(r.user.sub); }
  @Get("towns") @Header("Cache-Control","private, no-store")
  towns(@Query("q") query:string) { return searchHometowns(typeof query==="string"?query:""); }
  @Get("hometown-routes") @Header("Cache-Control","private, no-store")
  list(@Req() r:AuthenticatedRequest) { return this.practice.list(r.user.sub); }
  @Post("hometown-routes") @Header("Cache-Control","private, no-store")
  generate(@Req() r:AuthenticatedRequest,@Body() d:HometownGenerationDto,@Query("language") lang?:string) { return this.practice.generate(r.user.sub,d,lang==="nl"?"nl":"en"); }
  @Get("hometown-routes/:id") @Header("Cache-Control","private, no-store")
  route(@Req() r:AuthenticatedRequest,@Param("id") id:string) { return this.practice.getRoute(r.user.sub,id); }
  @Delete("hometown-routes/:id") @Header("Cache-Control","private, no-store")
  remove(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Body() d:PrivateSessionDto) { return this.practice.remove(r.user.sub,id,d); }
  @Post("hometown-routes/:id/sessions") @Header("Cache-Control","private, no-store")
  start(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Body() d:PrivateSessionDto) { return this.practice.start(r.user.sub,id,d); }
  @Post("hometown-sessions/:id/rejoin") @Header("Cache-Control","private, no-store")
  rejoin(@Req() req:AuthenticatedRequest,@Param("id") id:string,@Body() fix:RejoinDto,@Query("language") lang?:string) {
    return this.practice.rejoin(req.user.sub,id,fix,lang==="nl"?"nl":"en");
  }
  @Post("hometown-sessions/:id/navigation") @Header("Cache-Control","private, no-store")
  navigation(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Query("language") lang?:string) {
    return this.practice.navigation(r.user.sub,id,lang==="nl"?"nl":"en");
  }
  @Post("hometown-sessions/:id/track") @Header("Cache-Control","private, no-store")
  track(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Body() d:CreateTrackPointDto) { return this.practice.track(r.user.sub,id,d); }
  @Patch("hometown-sessions/:id/end") @Header("Cache-Control","private, no-store")
  end(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Body() d:PrivateSessionDto) { return this.practice.end(r.user.sub,id,d); }
  @Get("hometown-sessions/:id/report") @Header("Cache-Control","private, no-store")
  report(@Req() r:AuthenticatedRequest,@Param("id") id:string) {return this.practice.report(r.user.sub,id);}
  @Post("hometown-sessions/:id/reflection") @Header("Cache-Control","private, no-store")
  reflect(@Req() r:AuthenticatedRequest,@Param("id") id:string,@Body() d:HometownReflectionDto) { return this.practice.reflect(r.user.sub,id,d); }
}
