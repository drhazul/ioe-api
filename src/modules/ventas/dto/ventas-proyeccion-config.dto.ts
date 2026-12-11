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

export class VentasProyeccionConfigDto {
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(2020)
  @Max(2100)
  anioObjetivo!: number;

  @Transform(({ value }) =>
    String(value ?? '')
      .trim()
      .toUpperCase(),
  )
  @IsOptional()
  @IsString()
  @Length(0, 20)
  suc = '';

  @Transform(({ value }) => Number(value))
  @IsNumber()
  @Min(-1)
  @Max(5)
  crecimientoConservador!: number;

  @Transform(({ value }) => Number(value))
  @IsNumber()
  @Min(-1)
  @Max(5)
  crecimientoBase!: number;

  @Transform(({ value }) => Number(value))
  @IsNumber()
  @Min(-1)
  @Max(5)
  crecimientoOptimista!: number;
}
