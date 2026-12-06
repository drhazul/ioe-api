import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class SaveRifaConfigDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2, allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(90071992547409)
  MONTO_MINIMO!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2, allowInfinity: false, allowNaN: false })
  @Min(0.01)
  @Max(90071992547409)
  IMPORTE_POR_FOLIO!: number;

  @IsOptional()
  @IsBoolean()
  TODAS_FORMAS?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  FORMAS?: number[];

  @IsOptional()
  @IsBoolean()
  HABILITADA?: boolean;
}
