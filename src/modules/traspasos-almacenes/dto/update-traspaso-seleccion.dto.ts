import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateTraspasoSeleccionDto {
  @IsBoolean()
  confirmar: boolean;

  @ValidateIf((dto: UpdateTraspasoSeleccionDto) => dto.confirmar)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  articulos?: number[];
}
