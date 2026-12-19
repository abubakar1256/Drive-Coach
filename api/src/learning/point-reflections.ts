import { BadRequestException, ConflictException } from "@nestjs/common";
import { ArrayMaxSize, ArrayUnique, Equals, IsArray, IsIn, IsInt, Min, validateSync } from "class-validator";
import { plainToInstance } from "class-transformer";
import { focusCodes, type FocusCode } from "./personalization-policy";

export class PointReflectionDto {
  @Equals(true) parked!: boolean;
  @IsInt() @Min(1) number!: number;
  @IsIn(["good","practice","unsure"]) rating!: "good"|"practice"|"unsure";
  @IsArray() @ArrayUnique() @ArrayMaxSize(12) @IsIn([...focusCodes],{each:true}) skills!: FocusCode[];
}
export type PointAnswer=Omit<PointReflectionDto,"parked"> & {savedAt:string};

function valid(dto:PointReflectionDto) {
  return !validateSync(dto,{whitelist:true,forbidNonWhitelisted:true}).length &&
    (dto.rating==="practice") === (dto.skills.length>0);
}

// Only the uninterrupted, one-based prefix is eligible for the series.
export function pointAnswers(raw:unknown, visited:number, total:number):PointAnswer[] {
  const answers:PointAnswer[]=[];
  if (!Array.isArray(raw)) return answers;
  for (const a of raw.slice(0,Math.min(visited,total))) {
    if (a?.number!==answers.length+1 || typeof a.savedAt!=="string" || !Number.isFinite(Date.parse(a.savedAt))) break;
    const dto=Object.assign(new PointReflectionDto(),{number:a.number,rating:a.rating,skills:a.skills,parked:true});
    if (!valid(dto)) break;
    answers.push(a);
  }
  return answers;
}

export function appendPoint(answers:PointAnswer[], visited:number, body:PointReflectionDto) {
  const dto=plainToInstance(PointReflectionDto,body);
  if (!dto || !valid(dto)) throw new BadRequestException("Confirm you are parked and choose a valid point reflection.");
  const {number,rating,skills}=dto;
  const existing=answers[number-1];
  if (existing && existing.rating===rating && JSON.stringify(existing.skills)===JSON.stringify(skills)) return answers;
  if (number!==answers.length+1 || number>visited) throw new ConflictException("Review the next GPS-visited point in order.");
  return [...answers,{number,rating,skills,savedAt:new Date().toISOString()}];
}
