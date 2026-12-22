import { ForbiddenException } from '@nestjs/common';
import { PromocionesService } from './promociones.service';
import { PromocionesController } from './promociones.controller';

describe('Promociones por folio', () => {
  const user = { sub: 2, roleId: 3, username: 'TEST', suc: 'DF01' } as any;
  const setup = (front: string, branch = 'DF04') => {
    const access = {
      getEffectiveCrudPermissions: jest.fn(async (_u, code) => ({
        canRead: code === front,
        canUpdate: code === front,
      })),
      getUserBranchScope: jest.fn(async (_u, code) => ({
        accesoTotal: false,
        sucursales: [code === 'PV_CAJAS' ? 'DF04' : 'DF05'],
      })),
    };
    const tx = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('sp_ps_folio_mutex_acquire')) {
          return [{ IDFOL_CURRENT: 'REAL', IDFOL_INITIAL: 'REAL', EXISTE: 1 }];
        }
        if (sql.includes('FROM dbo.PV_CTR_FOL_ASVR')) {
          return [{ IDFOL: 'REAL', SUC: branch }];
        }
        return [];
      }),
      connect: jest.fn(),
      startTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      commitTransaction: jest.fn(),
    };
    const db = {
      query: jest.fn().mockResolvedValue([{ T_EXISTS: 1, P_EXISTS: 1 }]),
      transaction: jest.fn((fn) => fn(tx)),
      createQueryRunner: () => tx,
    };
    const service = new PromocionesService(db as any, undefined, access as any);
    return {
      access,
      db,
      tx,
      service,
      controller: new PromocionesController(service),
    };
  };
  it.each([
    ['PV_CAJAS', 'DF04'],
    ['PV_PROMO_GES', 'DF05'],
  ])('autoriza %s con su sucursal', async (front, branch) => {
    for (const op of ['aplicadas', 'evaluar'] as const) {
      const { controller, tx } = setup(front, branch);
      await expect(controller[op]('INICIAL', user)).resolves.toMatchObject({
        idfol: 'REAL',
      });
      expect(tx.query).toHaveBeenLastCalledWith(
        expect.stringContaining('EXEC dbo.sp_promo_'),
        ['REAL'],
      );
    }
  });
  it.each([
    ['PV_CAJAS', 'DF05'],
    ['PV_PROMO_GES', 'DF04'],
  ])('no combina %s con sucursal ajena', async (front, branch) => {
    for (const op of ['aplicadas', 'evaluar', 'aplicar'] as const) {
      const { controller, tx } = setup(front, branch);
      const call =
        op === 'aplicar'
          ? controller.aplicar('INICIAL', {}, user)
          : controller[op]('INICIAL', user);
      await expect(call).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.query).toHaveBeenCalledTimes(op === 'aplicar' ? 2 : 1);
      if (op === 'aplicar') expect(tx.rollbackTransaction).toHaveBeenCalled();
    }
  });
  it('impide combinar R y U entre módulos', async () => {
    const { service, access, db } = setup('');
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({
      canRead: code === 'PV_CAJAS',
      canUpdate: code === 'PV_PROMO_GES',
    }));
    await expect(
      service.aplicarFolio('INICIAL', {}, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.query).not.toHaveBeenCalled();
  });
  it('adquiere mutex antes de borrar o actualizar renglones promo', async () => {
    const { service, tx } = setup('PV_CAJAS', 'DF04');
    jest.spyOn(service as any, 'ensureTableExists').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'tableExists').mockResolvedValue(false);
    jest.spyOn(service as any, 'loadTableColumns').mockResolvedValue(new Set());
    jest.spyOn(service as any, 'ensurePromoEvaluationProcedure').mockResolvedValue(undefined);

    await expect(service.aplicarFolio('INICIAL', {}, user)).resolves.toMatchObject({
      idfol: 'REAL', aplicaciones: 0,
    });

    expect(String(tx.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
    expect(String(tx.query.mock.calls[1][0])).toContain('PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)');
    expect(String(tx.query.mock.calls[2][0])).toContain('UPDATE dbo.PV_TICKET_LOG');
    expect(tx.commitTransaction).toHaveBeenCalled();
  });
  it('lectura en ambos no extiende U fuera del módulo que la otorga', async () => {
    const { service, access, tx } = setup('', 'DF05');
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({
      canRead: true,
      canUpdate: code === 'PV_CAJAS',
    }));
    await expect(
      service.aplicarFolio('INICIAL', {}, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.query).toHaveBeenCalledTimes(2);
  });
  it('permite el segundo módulo al tener ambos y mantiene C/U/D independientes', async () => {
    const { service, access } = setup('', 'DF05');
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canUpdate: false,
    });
    await expect(
      service.aplicadasPorFolio('INICIAL', user),
    ).resolves.toMatchObject({ idfol: 'REAL' });
  });
});
