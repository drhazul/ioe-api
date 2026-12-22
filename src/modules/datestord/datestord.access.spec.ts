import { GUARDS_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { AccessModule } from '../access/access.module';
import { DatEstOrdController } from './datestord.controller';
import { DatEstOrdModule } from './datestord.module';

it('registra AccessModule para resolver el guard de ACCESO_TOTAL', () => {
  expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, DatEstOrdModule)).toContain(AccessModule);
  expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, DatEstOrdModule)).toContain(ExplicitFrontTotalGuard);
});

it.each(['findAll', 'findOne', 'create', 'update', 'remove'] as const)(
  'requiere ADMIN y ACCESO_TOTAL explícito para %s',
  (method) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DatEstOrdController)).toContain(
      JwtAuthGuard,
    );
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      DatEstOrdController.prototype[method],
    );
    expect(guards).toContain(AdminOnlyGuard);
    expect(guards).toContain(ExplicitFrontTotalGuard);
  },
);
