import { DatmodulosController } from './datmodulos.controller';
import { DatmodulosService } from './datmodulos.service';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

describe('DatmodulosController', () => {
  it('should be defined', () => {
    expect(new DatmodulosController({} as DatmodulosService)).toBeDefined();
  });

  it.each(['create', 'update', 'remove'] as const)('protege %s con guard administrativo', (method) => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, DatmodulosController.prototype[method]),
    ).toContain(AdminOnlyGuard);
  });

  it.each(['findAll', 'findOne'] as const)('protege %s con acceso total explícito', (method) => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, DatmodulosController.prototype[method]),
    ).toContain(
      ExplicitFrontTotalGuard,
    );
  });
});
