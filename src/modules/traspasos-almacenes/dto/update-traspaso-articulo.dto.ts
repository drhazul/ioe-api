import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';

export class UpdateTraspasoArticuloDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  cantidad: number;
}
