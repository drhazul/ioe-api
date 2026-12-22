import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const ALMACEN_ORIGEN = ['001', '002'];
const ALMACEN_DESTINO = ['001', '002', 'T001'];

export class CreateTraspasoAlmacenDto {
  @IsString()
  @IsIn(ALMACEN_ORIGEN)
  almSal: string;

  @IsString()
  @IsIn(ALMACEN_DESTINO)
  almEnt: string;

  @IsString()
  sucSal: string;

  @IsString()
  sucEnt: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  obs?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  docFuente?: string;
}
