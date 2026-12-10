import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateTraspasoEstatusDto {
  @IsString()
  @IsIn(['LIBERADO', 'ENVIADO', 'COMPLETADO', 'CANCELADO', 'RECHAZADO'])
  estatus: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  usrR?: string;
}
