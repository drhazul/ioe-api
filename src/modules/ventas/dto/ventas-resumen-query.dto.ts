import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

const trim = (value: unknown): string => String(value ?? '').trim();

export class VentasResumenQueryDto {
  @ApiPropertyOptional({ enum: ['general', 'clientes', 'productos'] })
  @Transform(({ value }) => trim(value).toLowerCase())
  @IsOptional()
  @IsString()
  @IsIn(['general', 'clientes', 'productos'])
  tipo?: string;

  @ApiProperty({ description: 'Fecha inicial del periodo (YYYY-MM-DD)' })
  @Transform(({ value }) => trim(value))
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'desde debe tener formato YYYY-MM-DD',
  })
  desde!: string;

  @ApiProperty({ description: 'Fecha final del periodo (YYYY-MM-DD)' })
  @Transform(({ value }) => trim(value))
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'hasta debe tener formato YYYY-MM-DD',
  })
  hasta!: string;

  @ApiPropertyOptional({ description: 'Sucursal a consultar' })
  @Transform(({ value }) => trim(value).toUpperCase())
  @IsOptional()
  @IsString()
  @Length(1, 20)
  suc?: string;

  @ApiPropertyOptional({ description: 'Código o nombre del cliente' })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(1, 120)
  cliente?: string;

  @ApiPropertyOptional({
    description: 'Artículo, UPC o descripción del producto',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(1, 160)
  producto?: string;

  @ApiPropertyOptional({
    description:
      'Identificador exacto del producto seleccionado en el buscador',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(1, 220)
  productoId?: string;

  @ApiPropertyOptional({
    description: 'Identificador exacto del cliente seleccionado en el buscador',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(1, 80)
  clienteId?: string;

  @ApiPropertyOptional({ enum: ['monto', 'unidades'] })
  @Transform(({ value }) => trim(value).toLowerCase())
  @IsOptional()
  @IsString()
  @IsIn(['monto', 'unidades'])
  vista?: string;

  @ApiPropertyOptional({ enum: ['ANUAL', 'MENSUAL', 'SEMANAL', 'DIARIO'] })
  @Transform(({ value }) => trim(value).toUpperCase())
  @IsOptional()
  @IsString()
  @IsIn(['ANUAL', 'MENSUAL', 'SEMANAL', 'DIARIO'])
  granularidad?: string;

  @ApiPropertyOptional({
    description: 'Años comparativos, por ejemplo 2025,2026',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(9, 19)
  compararAnios?: string;

  @ApiPropertyOptional({
    description:
      'Periodos exactos comparativos, por ejemplo 2026-01,2025-01,2024-01',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(7, 500)
  periodos?: string;

  @ApiPropertyOptional({
    description: 'Meses a excluir del desglose anual, por ejemplo 10 o 2,10',
  })
  @Transform(({ value }) => trim(value))
  @IsOptional()
  @IsString()
  @Length(1, 35)
  excluirMeses?: string;
}
