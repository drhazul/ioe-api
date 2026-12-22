import { IsArray, IsInt, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';

export class AssignFrontModulesToGroupDto {
  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  idModFront: number[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  expectedIdModFront?: number[];
}
