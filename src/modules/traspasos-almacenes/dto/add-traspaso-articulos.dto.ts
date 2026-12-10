import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class TraspasoArticuloDto {
  @IsString()
  @MaxLength(50)
  art: string;

  @IsString()
  @MaxLength(255)
  descripcion: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  cantidad: number;
}

export class AddTraspasoArticulosDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TraspasoArticuloDto)
  articulos: TraspasoArticuloDto[];
}
