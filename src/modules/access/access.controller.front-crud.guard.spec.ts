import { ExplicitFrontTotalGuard } from './explicit-front-total.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { AccessController } from './access.controller';

describe('permisos CRUD por grupo Front', () => {
  it('exige total para lectura y ADMIN para escritura', () => {
    for (const method of [
      'listGrupoFrontCrudPermissions',
      'listGrupoFrontCrudSummary',
      'listGrupoFrontBackendCandidates',
      'setSingleFrontCrudPermissions',
      'setGrupoFrontCrudPermissions',
    ] as const) {
      expect(
        Reflect.getMetadata(GUARDS_METADATA, AccessController.prototype[method]),
      ).toContain(method.startsWith('list') ? ExplicitFrontTotalGuard : AdminOnlyGuard);
    }
  });

  it('restringe la lectura legacy por rol Backend a Admin', () => {
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        AccessController.prototype.getBackendPerms,
      ),
    ).toContain(AdminOnlyGuard);
  });
});
