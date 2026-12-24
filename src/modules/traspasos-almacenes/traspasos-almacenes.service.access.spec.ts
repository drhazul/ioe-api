import { ForbiddenException } from '@nestjs/common';
import { TraspasosAlmacenesService } from './traspasos-almacenes.service';

const user: any = { sub: 42, roleId: 7, username: 'usuario', suc: 'DF01' };

function setup(
  branchScope: { accesoTotal: boolean; sucursales: string[] },
  validBranches: string[] = ['DF01', 'DF04'],
) {
  const access = {
    getUserBranchScope: jest.fn().mockResolvedValue(branchScope),
  };
  const dataSource = {
    query: jest.fn().mockResolvedValue(validBranches.map((SUC) => ({ SUC }))),
  };
  return {
    access,
    dataSource,
    service: new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    ),
  };
}

describe('TraspasosAlmacenesService branch ACL', () => {
  it('uses only exact active UMS assignments for DAT_JAA_TRAS', async () => {
    const { service, access } = setup({
      accesoTotal: false,
      sucursales: ['df01', 'DF04'],
    });
    await expect((service as any).resolveBranchScope(user)).resolves.toEqual({
      accesoTotal: false,
      sucursales: ['DF01', 'DF04'],
    });
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      { sub: 42, roleId: 7, username: 'usuario' },
      'DAT_JAA_TRAS',
    );
  });

  it('uses primary SUC only when no UMS rows exist and rejects 000', async () => {
    const { service } = setup({ accesoTotal: false, sucursales: [] });
    await expect((service as any).resolveBranchScope(user)).resolves.toEqual({
      accesoTotal: false,
      sucursales: ['DF01'],
    });
    await expect(
      (service as any).resolveBranchScope({ ...user, suc: '000' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not treat UMS 000 as total or fall back to primary SUC', async () => {
    const { service } = setup({ accesoTotal: false, sucursales: ['000'] }, []);
    await expect(
      (service as any).resolveBranchScope(user),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses total scope only when AccessService reports explicit Front total', async () => {
    const { service, dataSource } = setup({
      accesoTotal: true,
      sucursales: [],
    });
    await expect((service as any).resolveBranchScope(user)).resolves.toEqual({
      accesoTotal: true,
      sucursales: [],
    });
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('requires both document branches within scope and valid in DAT_SUC', async () => {
    const { service } = setup(
      { accesoTotal: false, sucursales: ['DF01', 'DF04'] },
      ['DF01', 'DF04', 'DF05'],
    );
    const scope = await (service as any).resolveBranchScope(user);
    await expect(
      (service as any).assertBranchScope(scope, ['DF01', 'DF04']),
    ).resolves.toBeUndefined();
    await expect(
      (service as any).assertBranchScope(scope, ['DF01', 'DF05']),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('filters list to documents whose source and destination are both assigned', async () => {
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF01', 'DF04'],
      }),
    };
    const dataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ SUC: 'DF01' }, { SUC: 'DF04' }])
        .mockResolvedValueOnce([{ total: 0 }])
        .mockResolvedValueOnce([]),
    };
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await service.findAll({}, user);

    const [countSql, countParams] = dataSource.query.mock.calls[1];
    expect(countSql).toContain('SUC_SAL');
    expect(countSql).toContain('SUC_ENT');
    expect(countParams).toEqual(['DF01', 'DF04', 'DF01', 'DF04']);
  });

  it('returns only assigned branches with the picker contract', async () => {
    const { service, dataSource } = setup({
      accesoTotal: false,
      sucursales: ['DF04'],
    });
    dataSource.query.mockResolvedValueOnce([{ SUC: 'DF01' }, { SUC: 'DF04' }]);
    dataSource.query.mockResolvedValueOnce([
      { suc: 'DF04', nombre: 'Córdoba' },
    ]);
    await expect(service.findBranches(user)).resolves.toEqual([
      { suc: 'DF04', nombre: 'Córdoba' },
    ]);
  });

  it('keeps valid BORRADOR to CANCELADO transition and rejects invalid BORRADOR to ENVIADO', async () => {
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF01'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF01' }]),
      transaction: jest.fn(),
    };
    const header = {
      ESTATUS: 'BORRADOR',
      ALM_SAL: '001',
      ALM_ENT: '002',
      SUC_SAL: 'DF01',
      SUC_ENT: 'DF01',
      CONF_ART: 1,
      DOC_ENT: null,
      DOC_SAL: null,
    };
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (sql.includes('SELECT SUC_SAL, ALM_SAL, SUC_ENT, ALM_ENT'))
          return [header];
        if (sql.includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE')) {
          return [{ ...header, ESTATUS: 'CANCELADO' }];
        }
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await expect(
      service.updateStatus('00000001', { estatus: 'CANCELADO' } as never, user),
    ).resolves.toMatchObject({ ESTATUS: 'CANCELADO' });
    await expect(
      service.updateStatus('00000001', { estatus: 'ENVIADO' } as never, user),
    ).rejects.toThrow('No se permite cambiar');
    expect(
      manager.query.mock.calls.filter(([sql]) =>
        String(sql).includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE'),
      ),
    ).toHaveLength(1);
  });

  it('accepts active workshop receiver from actual destination branch without fixed IDs', async () => {
    const header = {
      ESTATUS: 'BORRADOR',
      ALM_SAL: '001',
      ALM_ENT: 'T001',
      SUC_SAL: 'DF04',
      SUC_ENT: 'DF04',
      CONF_ART: 1,
      DOC_ENT: null,
      DOC_SAL: null,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (sql.includes('FROM dbo.PV_OPV')) return [{ IDOPV: '70123' }];
        if (sql.includes('SELECT COUNT(1) AS total')) return [{ total: 1 }];
        if (sql.includes('SELECT d.ART,')) return [];
        if (sql.includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE')) {
          return [{ ...header, ESTATUS: 'LIBERADO' }];
        }
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await expect(
      service.updateStatus(
        'TR-DF04',
        { estatus: 'LIBERADO', usrR: '70123' } as never,
        user,
      ),
    ).resolves.toMatchObject({ ESTATUS: 'LIBERADO' });

    const receiverQuery = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM dbo.PV_OPV'),
    );
    expect(receiverQuery?.[1]).toEqual(['70123', 'DF04']);
    expect(String(receiverQuery?.[0])).not.toContain(
      "IN ('6003', '6004', '5017')",
    );
  });

  it('records selected T001 workshop items in INSUMO_HIST inside completion transaction', async () => {
    const header = {
      ESTATUS: 'ENVIADO',
      ALM_SAL: '001',
      ALM_ENT: 'T001',
      SUC_SAL: 'DF04',
      SUC_ENT: 'DF04',
      CONF_ART: 1,
      DOC_ENT: null,
      DOC_SAL: null,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (sql.includes('TRASPASO_STOCK_ALMACEN WHERE DOC = @0')) {
          return [{ total: 0 }];
        }
        if (sql.includes('FCN_CONT IS NOT NULL')) return [{ total: 0 }];
        if (sql.includes('SELECT COUNT(1) AS total')) return [{ total: 1 }];
        if (sql.includes('SELECT d.ART,')) return [];
        if (sql.includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE')) {
          return [{ ...header, ESTATUS: 'COMPLETADO' }];
        }
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await expect(
      service.updateStatus(
        'TR-INS-1',
        { estatus: 'COMPLETADO' } as never,
        user,
      ),
    ).resolves.toMatchObject({ ESTATUS: 'COMPLETADO' });

    const historyInsert = manager.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO dbo.INSUMO_HIST'),
    );
    expect(historyInsert?.[1]).toEqual(['TR-INS-1', 'DF04']);
    expect(String(historyInsert?.[0])).toContain('NOT EXISTS');
    expect(String(historyInsert?.[0])).toContain('d.INCLUIR = 1');
  });

  it('rejects T001 completion before stock writes when history values exceed DEV schema lengths', async () => {
    const header = {
      ESTATUS: 'ENVIADO',
      ALM_SAL: '001',
      ALM_ENT: 'T001',
      SUC_SAL: 'DF04',
      SUC_ENT: 'DF04',
      CONF_ART: 1,
      DOC_ENT: null,
      DOC_SAL: null,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (sql.includes('TRASPASO_STOCK_ALMACEN WHERE DOC = @0')) {
          return [{ total: 0 }];
        }
        if (sql.includes('FCN_CONT IS NOT NULL')) return [{ total: 0 }];
        if (sql.includes('SELECT COUNT(1) AS total')) return [{ total: 1 }];
        if (sql.includes('SELECT d.ART,')) return [];
        if (sql.includes('LEN(@1) > 10')) return [{ IDPD: 77 }];
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await expect(
      service.updateStatus(
        'TR-OVERFLOW',
        { estatus: 'COMPLETADO' } as never,
        user,
      ),
    ).rejects.toThrow('supera el tamaño permitido');
    expect(
      manager.query.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO dbo.TRASPASO_STOCK_ALMACEN'),
      ),
    ).toBe(false);
    expect(
      manager.query.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE'),
      ),
    ).toBe(false);
  });

  it('does not create INSUMO_HIST for completed transfers to other warehouses', async () => {
    const header = {
      ESTATUS: 'ENVIADO',
      ALM_SAL: '001',
      ALM_ENT: '002',
      SUC_SAL: 'DF04',
      SUC_ENT: 'DF04',
      CONF_ART: 1,
      DOC_ENT: null,
      DOC_SAL: null,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (sql.includes('TRASPASO_STOCK_ALMACEN WHERE DOC = @0')) {
          return [{ total: 0 }];
        }
        if (sql.includes('FCN_CONT IS NOT NULL')) return [{ total: 0 }];
        if (sql.includes('SELECT COUNT(1) AS total')) return [{ total: 1 }];
        if (sql.includes('SELECT d.ART,')) return [];
        if (sql.includes('UPDATE dbo.TRASPASO_CTRL_DOCPRE')) {
          return [{ ...header, ESTATUS: 'COMPLETADO' }];
        }
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );

    await service.updateStatus(
      'TR-OTHER',
      { estatus: 'COMPLETADO' } as never,
      user,
    );
    expect(
      manager.query.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO dbo.INSUMO_HIST'),
      ),
    ).toBe(false);
  });

  it('allows valid TALLER/INSUMOS articles when destination is T001', async () => {
    const header = {
      ESTATUS: 'BORRADOR',
      ALM_SAL: '001',
      ALM_ENT: 'T001',
      SUC_SAL: 'DF01',
      SUC_ENT: 'DF01',
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF01'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF01' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (query: string) => {
        if (query.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        if (query.includes('TRY_CONVERT(FLOAT, SUBD) = 302')) {
          return [{ ART: 'INS-001' }];
        }
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );
    const insertRows = jest
      .spyOn(service as any, 'insertArticleRows')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'recalculateHeader')
      .mockResolvedValue(undefined);
    jest.spyOn(service as any, 'registerHistory').mockResolvedValue(undefined);

    await expect(
      service.addArticles(
        'TR-1',
        {
          articulos: [
            { art: 'INS-001', descripcion: 'Insumo taller', cantidad: 1 },
          ],
        } as never,
        user,
      ),
    ).resolves.toEqual([]);

    const hierarchyQuery = manager.query.mock.calls.find(([query]) =>
      String(query).includes('TRY_CONVERT(FLOAT, SUBD) = 302'),
    );
    expect(String(hierarchyQuery?.[0])).toContain(
      'TRY_CONVERT(FLOAT, DEPA) = 3',
    );
    expect(hierarchyQuery?.[1]).toEqual(['DF01', 'INS-001']);
    expect(insertRows).toHaveBeenCalledTimes(1);
  });

  it('rejects non TALLER/INSUMOS articles for destination T001 before insert', async () => {
    const header = {
      ESTATUS: 'BORRADOR',
      ALM_SAL: '001',
      ALM_ENT: 'T001',
      SUC_SAL: 'DF01',
      SUC_ENT: 'DF01',
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF01'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF01' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (query: string) => {
        if (query.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );
    const insertRows = jest.spyOn(service as any, 'insertArticleRows');

    await expect(
      service.addArticles(
        'TR-1',
        {
          articulos: [
            {
              art: 'ART-NO-INSUMO',
              descripcion: 'Artículo fuera de jerarquía',
              cantidad: 1,
            },
          ],
        } as never,
        user,
      ),
    ).rejects.toThrow(
      'Los traspasos a Taller solo permiten artículos de la jerarquía TALLER / INSUMOS.',
    );
    expect(
      manager.query.mock.calls.some(
        ([query]) =>
          String(query).includes('TRY_CONVERT(FLOAT, DEPA) = 3') &&
          String(query).includes('TRY_CONVERT(FLOAT, SUBD) = 302'),
      ),
    ).toBe(true);
    expect(insertRows).not.toHaveBeenCalled();
  });

  it('does not apply the TALLER/INSUMOS-only gate to other destinations', async () => {
    const header = {
      ESTATUS: 'BORRADOR',
      ALM_SAL: '001',
      ALM_ENT: '002',
      SUC_SAL: 'DF01',
      SUC_ENT: 'DF01',
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF01'],
      }),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ SUC: 'DF01' }]),
      transaction: jest.fn(),
    };
    const manager = {
      query: jest.fn().mockImplementation(async (query: string) => {
        if (query.includes('SELECT ESTATUS, ALM_SAL')) return [header];
        return [];
      }),
    };
    dataSource.transaction.mockImplementation(
      (callback: (manager: unknown) => unknown) => callback(manager),
    );
    const service = new TraspasosAlmacenesService(
      dataSource as never,
      access as never,
    );
    const insertRows = jest
      .spyOn(service as any, 'insertArticleRows')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'recalculateHeader')
      .mockResolvedValue(undefined);
    jest.spyOn(service as any, 'registerHistory').mockResolvedValue(undefined);

    await expect(
      service.addArticles(
        'TR-1',
        {
          articulos: [
            {
              art: 'ART-GENERAL',
              descripcion: 'Artículo general',
              cantidad: 1,
            },
          ],
        } as never,
        user,
      ),
    ).resolves.toEqual([]);

    expect(
      manager.query.mock.calls.some(([query]) =>
        String(query).includes('TRY_CONVERT(FLOAT, SUBD) = 302'),
      ),
    ).toBe(false);
    expect(insertRows).toHaveBeenCalledTimes(1);
  });
});
