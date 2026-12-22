import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';

function strictBoolean({ obj, key }: TransformFnParams): boolean | string {
  const raw = (obj as Record<string, unknown>)[String(key)];
  return typeof raw === 'boolean' ? raw : '__invalid_boolean__';
}

function strictOptionalBoolean({ obj, key }: TransformFnParams): boolean | string | undefined {
  const raw = (obj as Record<string, unknown>)[String(key)];
  if (raw === undefined) return undefined;
  return typeof raw === 'boolean' ? raw : '__invalid_boolean__';
}

export class FrontCrudPermissionDto {
  @Type(() => Number)
  @IsInt()
  idModFront: number;

  @Type(() => Number)
  @IsInt()
  idModulo: number;

  @Transform(strictBoolean)
  @IsBoolean()
  canRead: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canCreate: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canUpdate: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canDelete: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  activo: boolean;
}

export class SetFrontCrudPermissionsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FrontCrudPermissionDto)
  permisos: FrontCrudPermissionDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FrontCrudPermissionDto)
  expectedPermisos: FrontCrudPermissionDto[];
}

export class SetSingleFrontCrudDto {
  @Type(() => Number)
  @IsInt()
  idModFront: number;

  @Transform(strictBoolean)
  @IsBoolean()
  canRead: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canCreate: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canUpdate: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  canDelete: boolean;

  @Transform(strictBoolean)
  @IsBoolean()
  activo: boolean;

  @IsOptional()
  @Transform(strictOptionalBoolean)
  @IsBoolean()
  preserveInactiveMaximum?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FrontCrudPermissionDto)
  expectedPermisos: FrontCrudPermissionDto[];
}
