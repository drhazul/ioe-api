import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

const trim = (value: unknown): string => String(value ?? '').trim();

export class VentasProyeccionQueryDto {
  @ApiPropertyOptional({
    description: 'Año que se desea proyectar',
    example: 2027,
  })
  @Transform(({ value }) => Number(value))
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  anioObjetivo?: number;

  @ApiPropertyOptional({
    description: 'Sucursal a consultar; vacío significa todas',
  })
  @Transform(({ value }) => trim(value).toUpperCase())
  @IsOptional()
  @IsString()
  @Length(1, 20)
  suc?: string;

  @ApiPropertyOptional({
    description: 'Crecimiento del escenario conservador',
    example: 0.05,
  })
  @Transform(({ value }) => Number(value))
  @IsOptional()
  @IsNumber()
  crecimientoConservador?: number;

  @ApiPropertyOptional({
    description: 'Crecimiento del escenario base',
    example: 0.1,
  })
  @Transform(({ value }) => Number(value))
  @IsOptional()
  @IsNumber()
  crecimientoBase?: number;

  @ApiPropertyOptional({
    description: 'Crecimiento del escenario optimista',
    example: 0.15,
  })
  @Transform(({ value }) => Number(value))
  @IsOptional()
  @IsNumber()
  crecimientoOptimista?: number;
}
