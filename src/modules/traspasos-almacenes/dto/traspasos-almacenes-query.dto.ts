import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class TraspasosAlmacenesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional() @IsString() doc?: string;
  @IsOptional() @IsString() usuario?: string;
  @IsOptional()
  @IsString()
  @IsIn(['DF01', 'DF04', 'DF05', 'DF06'])
  sucursal?: string;
  @IsOptional() @IsString() @IsIn(['001', '002', 'T001']) tipo?: string;
  @IsOptional()
  @IsString()
  @IsIn([
    'BORRADOR',
    'LIBERADO',
    'ENVIADO',
    'COMPLETADO',
    'CANCELADO',
    'RECHAZADO',
  ])
  estatus?: string;
  @IsOptional() @IsString() fecha?: string;
}
