import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { RolesController } from './roles.controller';

describe('administración de roles', () => {
  it('exige ADMIN y ACCESO_TOTAL para escrituras, y ACCESO_TOTAL para lecturas directas', () => {
    for (const method of ['create', 'update', 'remove'] as const) {
      expect(Reflect.getMetadata(GUARDS_METADATA, RolesController.prototype[method])).toContain(AdminOnlyGuard);
      expect(Reflect.getMetadata(GUARDS_METADATA, RolesController.prototype[method])).toContain(ExplicitFrontTotalGuard);
    }
    for (const method of ['findAll', 'findOne'] as const) {
      expect(Reflect.getMetadata(GUARDS_METADATA, RolesController.prototype[method])).toContain(ExplicitFrontTotalGuard);
    }
  });
});
