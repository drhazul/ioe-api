import { PuestosController } from '../puestos/puestos.controller';
import { IncidenciasVacacionesController } from '../incidencias-vacaciones/incidencias-vacaciones.controller';
import { HorariosController } from '../horarios/horarios.controller';
import { ColaboradoresController } from '../colaboradores/colaboradores.controller';
import { AsistenciaController } from '../asistencia/asistencia.controller';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CatCtasController } from '../cat-ctas/cat-ctas.controller';
import { DatRetCtrSvrController } from '../datretctrsvr/datretctrsvr.controller';
import { DatRetDetSvrController } from '../datretdetsvr/datretdetsvr.controller';
import { DatRetDetEfecSvrController } from '../datretdetefecsvr/datretdetefecsvr.controller';
import { OrdFlujoVisController } from '../ord-flujo-vis/ord-flujo-vis.controller';
import { AccessService } from './access.service';
import { ExplicitFrontTotalGuard } from './explicit-front-total.guard';

describe('Administración exclusiva por grupo Front total', () => {
  it.each([CatCtasController, PuestosController, IncidenciasVacacionesController, HorariosController, ColaboradoresController, AsistenciaController, OrdFlujoVisController, DatRetCtrSvrController,
    DatRetDetSvrController, DatRetDetEfecSvrController])('%p protege todas sus rutas', controller => {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([
      JwtAuthGuard, ExplicitFrontTotalGuard,
    ]);
  });

  it.each([[0, false], [1, false], [15011, true]])('rol %i con total %s', async (roleId, total) => {
    const hasExplicitFrontTotal = jest.fn().mockResolvedValue(total);
    const guard = new ExplicitFrontTotalGuard({ hasExplicitFrontTotal } as unknown as AccessService);
    const ctx = { switchToHttp: () => ({ getRequest: () => ({ user: { sub: 7, roleId } }) }) };
    const result = guard.canActivate(ctx as unknown as ExecutionContext);
    if (total) await expect(result).resolves.toBe(true);
    else await expect(result).rejects.toThrow(ForbiddenException);
    expect(hasExplicitFrontTotal).toHaveBeenCalledWith(7, roleId);
  });
});
