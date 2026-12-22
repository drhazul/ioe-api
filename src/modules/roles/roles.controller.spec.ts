import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { RolesModule } from './roles.module';
import { RolesController } from './roles.controller';

describe('RolesController', () => {
  it.each([
    ['findAll', '/', RequestMethod.GET],
    ['findOne', ':id', RequestMethod.GET],
  ] as const)('%s requires explicit total access', (methodName, path, method) => {
    const handler = (RolesController.prototype as any)[methodName];
    expect(Reflect.getMetadata(PATH_METADATA, handler) ?? '').toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
      ExplicitFrontTotalGuard,
    );
  });

  it.each(['create', 'update', 'remove'] as const)(
    '%s keeps AdminOnlyGuard for writes',
    (methodName) => {
      const handler = (RolesController.prototype as any)[methodName];
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
        AdminOnlyGuard,
      );
    },
  );

  it('registers the total-access guard with its AccessService module', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, RolesModule),
    ).toContain(ExplicitFrontTotalGuard);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, RolesModule)).toContain(
      AccessModule,
    );
  });
});
