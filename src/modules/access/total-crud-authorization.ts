import { ForbiddenException } from '@nestjs/common';
import type { AccessService } from './access.service';

const operationFlag = {
  GET: 'canRead',
  HEAD: 'canRead',
  POST: 'canCreate',
  PATCH: 'canUpdate',
  DELETE: 'canDelete',
} as const;

type CrudFlag = (typeof operationFlag)[keyof typeof operationFlag];
type CrudAuthorizationUser = Parameters<AccessService['getEffectiveCrudAuthorization']>[0];

export async function assertTotalCrudAuthorization(
  access: AccessService,
  user: CrudAuthorizationUser,
  front: string,
  backend: string,
  method: string,
): Promise<void> {
  const flag = operationFlag[method.toUpperCase() as keyof typeof operationFlag] as
    | CrudFlag
    | undefined;
  if (!flag) throw new ForbiddenException('Sin acceso total para administrar sucursales.');

  const authorization = await access.getEffectiveCrudAuthorization(user, front, backend);
  if (!authorization.accesoTotal || !authorization.permissions[flag]) {
    throw new ForbiddenException('Sin acceso total para administrar sucursales.');
  }
}
