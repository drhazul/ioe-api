import { UsersCrudGuard } from './users-crud.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ForbiddenException } from '@nestjs/common';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { UsersController } from './users.controller';

describe('protección administrativa de usuarios', () => {
  it('protege escrituras y lecturas de usuarios', () => {
    for (const name of ['create', 'update', 'remove'] as const) {
      expect(Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype[name])).toContain(AdminOnlyGuard);
    }
    for (const name of ['findAll','findOne','nextCajaUsername','findAdministrativeList','findAdministrativeUser'] as const) {
      expect(Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype[name])).toContain(UsersCrudGuard);
    }
  });

  it('no considera rol o nivel nulo como cero administrativo', () => {
    const guard = new AdminOnlyGuard();
    const ctx = (user: object) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
    expect(() => guard.canActivate(ctx({ roleId: null, nivel: null }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx({ roleId: '', nivel: '' }))).toThrow(ForbiddenException);
    expect(guard.canActivate(ctx({ roleId: 0, nivel: null }))).toBe(true);
  });
});
