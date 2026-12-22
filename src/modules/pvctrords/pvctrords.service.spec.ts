import { HttpException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { CreateOrdFromQuoteLineDto } from './dto/create-ord-from-quote-line.dto';
import { PvCtrOrdsEntity } from './pvctrords.entity';
import { PvCtrOrdsRelationAuthStore } from './pvctrords-relation-auth.store';
import { PvCtrOrdsService } from './pvctrords.service';

describe('PvCtrOrdsService.createFromQuoteLine', () => {
  let service: PvCtrOrdsService;
  let dataSource: {
    query: jest.Mock;
    createQueryRunner: jest.Mock;
  };
  let relationAuthStore: {
    validate: jest.Mock;
    issue: jest.Mock;
  };
  let queryRunner: {
    connect: jest.Mock;
    startTransaction: jest.Mock;
    query: jest.Mock;
    commitTransaction: jest.Mock;
    rollbackTransaction: jest.Mock;
    release: jest.Mock;
  };
  let canDelete: boolean;

  const baseDto: CreateOrdFromQuoteLineDto = {
    idfol: 'DF01040220261210',
    ticketId: '75a760b7-0bc3-4647-be8f-8bd3ab515f47',
    art: 'ART-001',
    descArt: 'Articulo demo',
    ctd: 1,
    clien: 2,
    estado: 'PENDIENTE',
    tipo: 'LAB',
    suc: 'DF01',
    opv: '5001',
    fechaEntrega: '2026-02-13T12:00:00.000Z',
    comad: 'Comentario obligatorio',
    ordExistente: undefined,
    ticketRel: undefined,
    relationAuthorizationToken: undefined,
  };

  const baseUser = {
    sub: 10, roleId: 2,
    username: 'opv_demo',
    suc: 'DF01',
  } as any;

  const ticketLineRow = (overrides: Record<string, unknown> = {}) => ({
    ID: baseDto.ticketId,
    IDFOL: baseDto.idfol,
    UPC: '750000000001',
    ART: baseDto.art,
    DES: baseDto.descArt,
    CTD: baseDto.ctd,
    PVTA: 100,
    PVTAT: 100,
    ORD: null,
    IDDEV: null,
    CTDD: null,
    CTDDF: null,
    TICKET_REL: null,
    ...overrides,
  });
  const mutexRows = (...folios: string[]) =>
    folios.map((idfol, index) => ({
      REQUEST_ID: index + 1,
      IDFOL_CURRENT: idfol,
      IDFOL_INITIAL: idfol,
      EXISTIA: 1,
    }));

  beforeEach(() => {
    canDelete = false;
    const repo = {} as Repository<PvCtrOrdsEntity>;
    queryRunner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest.fn(),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = {
      query: jest.fn(),
      createQueryRunner: jest.fn(() => queryRunner),
    };
    const audit = {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;
    relationAuthStore = {
      validate: jest.fn(),
      issue: jest.fn(),
    };
    service = new PvCtrOrdsService(
      repo,
      dataSource as unknown as DataSource,
      audit,
      relationAuthStore as unknown as PvCtrOrdsRelationAuthStore,
      {getEffectiveCrudPermissions: async()=>({canRead:true,canUpdate:true,canDelete}),getUserBranchScope:async()=>({accesoTotal:false,sucursales:['DF01']})} as any,
    );
  });

  it('rechaza lectura sin identidad y baja sin permiso antes de SQL', async () => {
    await expect(service.findOne('A', {...baseUser,roleId:undefined})).rejects.toMatchObject({status:403});
    await expect(service.findOne('A', baseUser,'canDelete')).rejects.toMatchObject({status:403});
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('usa sucursal del folio si falta y exige ambas cuando difieren', async () => {
    dataSource.query.mockResolvedValueOnce([{SUC:'',folioSuc:'DF01'}])
      .mockResolvedValueOnce([{SUC:'DF01',folioSuc:'DF02'}])
      .mockResolvedValueOnce([{SUC:'DF02',folioSuc:'DF01'}]);
    await expect(service.findOne('A',baseUser)).resolves.toEqual({SUC:''});
    await expect(service.findOne('B',baseUser)).rejects.toMatchObject({status:403});
    await expect(service.findOne('C',baseUser)).rejects.toMatchObject({status:403});
  });

  it('exige D para quitar la ORD vinculada desde la cotización', async () => {
    await expect(
      service.deleteFromQuoteLine(
        { iord: 'A', ticketId: baseDto.ticketId, idfol: baseDto.idfol },
        baseUser,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });

  it('impide borrar una orden de otro folio antes de modificar datos', async () => {
    canDelete = true;
    queryRunner.query.mockResolvedValueOnce([{IDFOL:'otro',SUC:'DF01'}]);
    await expect(service.deleteFromQuoteLine({iord:'A',ticketId:baseDto.ticketId,idfol:baseDto.idfol},baseUser)).rejects.toMatchObject({status:403});
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('bloquea folio PS antes de releer ORD y rechaza si folio cambió', async () => {
    canDelete = true;
    queryRunner.query
      .mockResolvedValueOnce([{ IORD: 'A', IDFOL: baseDto.idfol, SUC: 'DF01' }])
      .mockResolvedValueOnce([
        {
          IDFOL_CURRENT: baseDto.idfol,
          IDFOL_INITIAL: baseDto.idfol,
          EXISTE: 1,
        },
      ])
      .mockResolvedValueOnce([{ IORD: 'A', IDFOL: 'DF01-OTRO', SUC: 'DF01' }]);

    await expect(
      service.deleteFromQuoteLine(
        { iord: 'A', ticketId: baseDto.ticketId },
        baseUser,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(String(queryRunner.query.mock.calls[1][0])).toContain(
      'sp_ps_folio_mutex_acquire',
    );
    expect(String(queryRunner.query.mock.calls[2][0])).toContain(
      'PV_CTR_ORDS WITH (UPDLOCK,HOLDLOCK)',
    );
    expect(queryRunner.query).toHaveBeenCalledTimes(3);
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('desvincula solo en el folio real cuando no se recibe idfol', async () => {
    canDelete = true;
    queryRunner.query.mockResolvedValueOnce([
      { IORD: 'A', IDFOL: baseDto.idfol, SUC: null, TICKET_REL: '' },
    ])
      .mockResolvedValueOnce([
        {
          IDFOL_CURRENT: baseDto.idfol,
          IDFOL_INITIAL: baseDto.idfol,
          EXISTE: 1,
        },
      ])
      .mockResolvedValueOnce([
        { IORD: 'A', IDFOL: baseDto.idfol, SUC: null, TICKET_REL: '' },
      ])
      .mockResolvedValueOnce([{SUC:'DF01',AUT:'CP',ESTA:'PENDIENTE',ORD:'A'}]);
    await service.deleteFromQuoteLine({iord:'A',ticketId:baseDto.ticketId},baseUser);
    expect(queryRunner.query).toHaveBeenLastCalledWith(expect.stringContaining('AND IDFOL = @2'),['A',baseDto.ticketId,baseDto.idfol]);
    expect(String(queryRunner.query.mock.calls[6][0])).toContain(
      "IF @@ROWCOUNT <> 1 THROW 51080, 'PV_TICKET_LOG_ROW_CONFLICT'",
    );
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
  });

  it('convierte una carrera al actualizar PV_TICKET_LOG en conflicto', async () => {
    canDelete = true;
    queryRunner.query
      .mockResolvedValueOnce([
        { IORD: 'A', IDFOL: baseDto.idfol, SUC: null, TICKET_REL: '' },
      ])
      .mockResolvedValueOnce([
        {
          IDFOL_CURRENT: baseDto.idfol,
          IDFOL_INITIAL: baseDto.idfol,
          EXISTE: 1,
        },
      ])
      .mockResolvedValueOnce([
        { IORD: 'A', IDFOL: baseDto.idfol, SUC: null, TICKET_REL: '' },
      ])
      .mockResolvedValueOnce([{ SUC: 'DF01', AUT: 'CP', ESTA: 'PENDIENTE', ORD: 'A' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(
        Object.assign(new Error('PV_TICKET_LOG_ROW_CONFLICT'), { number: 51080 }),
      );

    await expect(
      service.deleteFromQuoteLine(
        { iord: 'A', ticketId: baseDto.ticketId },
        baseUser,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('crea ORD y devuelve encabezado + detalles', async () => {
    const iord = 'DF01131930001';

    dataSource.query
      .mockResolvedValueOnce([
        { ID: baseDto.ticketId, ART: baseDto.art, CTD: baseDto.ctd, ORD: null },
      ])
      .mockResolvedValueOnce([{ USERNAME: 'opv_demo' }]);
    queryRunner.query
      .mockResolvedValueOnce(mutexRows(baseDto.idfol))
      .mockResolvedValueOnce([ticketLineRow()])
      .mockResolvedValueOnce([{SUC:'DF01',AUT:'CP',ESTA:'PENDIENTE',ORD:null}])
      .mockResolvedValueOnce([{ IORD: iord }])
      .mockResolvedValueOnce([{ IORD: iord, IDFOL: baseDto.idfol }])
      .mockResolvedValueOnce([
        { IORDP: `1${iord}`, IORD: iord, JOB: 'OD' },
        { IORDP: `2${iord}`, IORD: iord, JOB: 'OI' },
        { IORDP: `3${iord}`, IORD: iord, JOB: 'ADD' },
      ]);

    const result = await service.createFromQuoteLine(baseDto, baseUser, null);

    expect(result.created).toBe(true);
    expect(result.iord).toBe(iord);
    expect(result.header?.IORD).toBe(iord);
    expect(result.details).toHaveLength(3);
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(queryRunner.query).toHaveBeenCalledTimes(6);
    expect(String(queryRunner.query.mock.calls[0][0])).toContain(
      'sp_ps_folio_mutex_acquire_set',
    );
    expect(String(queryRunner.query.mock.calls[1][0])).toContain(
      'PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)',
    );
  });

  it('rechaza cuando clien = 1', async () => {
    await expect(
      service.createFromQuoteLine(
        {
          ...baseDto,
          clien: 1,
        },
        baseUser,
        null,
      ),
    ).rejects.toBeInstanceOf(HttpException);

    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            clien: 1,
          },
          baseUser,
          null,
        ),
      'CLIENT_REQUIRED',
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('rechaza cuando estado != PENDIENTE', async () => {
    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            estado: 'CERRADO',
          },
          baseUser,
          null,
        ),
      'INVALID_STATUS',
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('rechaza cuando ctd no es 1 o 0.5', async () => {
    dataSource.query.mockResolvedValueOnce([
      { ID: baseDto.ticketId, ART: baseDto.art, CTD: 2, ORD: null },
    ]);
    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            ticketId: 'linea-qty-invalida',
          },
          baseUser,
          null,
        ),
      'INVALID_QTY',
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it('rechaza cuando falta fecha de entrega', async () => {
    dataSource.query.mockResolvedValueOnce([
      { ID: baseDto.ticketId, ART: baseDto.art, CTD: baseDto.ctd, ORD: null },
    ]);
    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            fechaEntrega: undefined,
          },
          baseUser,
          null,
        ),
      'FCNM_REQUIRED',
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it('rechaza cuando COMAD esta vacio', async () => {
    dataSource.query.mockResolvedValueOnce([
      { ID: baseDto.ticketId, ART: baseDto.art, CTD: baseDto.ctd, ORD: null },
    ]);
    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            comad: '   ',
          },
          baseUser,
          null,
        ),
      'COMAD_REQUIRED',
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it('actualiza ORD existente cuando ordExistente > 0', async () => {
    const existingIord = 'DF01131930009';
    dataSource.query
      .mockResolvedValueOnce([
        {
          ID: baseDto.ticketId,
          ART: baseDto.art,
          CTD: baseDto.ctd,
          ORD: existingIord,
        },
      ])
      .mockResolvedValueOnce([{ USERNAME: 'opv_demo' }]);
    queryRunner.query
      .mockResolvedValueOnce(mutexRows(baseDto.idfol))
      .mockResolvedValueOnce([ticketLineRow({ ORD: existingIord })])
      .mockResolvedValueOnce([{SUC:'DF01',AUT:'CP',ESTA:'PENDIENTE',ORD:existingIord}])
      .mockResolvedValueOnce([{ IORD: existingIord, IDFOL:baseDto.idfol,SUC:"DF01" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IORD: existingIord, IDFOL: baseDto.idfol }])
      .mockResolvedValueOnce([
        { IORDP: `1${existingIord}`, IORD: existingIord, JOB: 'OD' },
      ]);

    const result = await service.createFromQuoteLine(
      {
        ...baseDto,
        ordExistente: existingIord,
      },
      baseUser,
      null,
    );

    expect(result.created).toBe(false);
    expect(result.updated).toBe(true);
    expect(result.iord).toBe(existingIord);
    expect(result.message).toBe('ORD existente actualizada correctamente');
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(queryRunner.query).toHaveBeenCalledTimes(7);
  });

  it('rechaza ticket relacionado de cliente distinto', async () => {
    relationAuthStore.validate.mockReturnValue({
      supervisorUserId: 77,
      requestedByUserId: baseUser.sub,
    });
    dataSource.query
      .mockResolvedValueOnce([
        { ID: baseDto.ticketId, ART: baseDto.art, CTD: baseDto.ctd, ORD: null },
      ])
      .mockResolvedValueOnce([{ USERNAME: 'opv_demo' }]);
    queryRunner.query
      .mockResolvedValueOnce(mutexRows(baseDto.idfol, 'DF10-REL-0001'))
      .mockResolvedValueOnce([ticketLineRow()])
      .mockResolvedValueOnce([{SUC:'DF01',AUT:'CP',ESTA:'PENDIENTE',ORD:null}])
      .mockResolvedValueOnce([{SUC:'DF01'}])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ID: 'linea-rel-cliente-distinto' }]);

    await assertErrorCode(
      () =>
        service.createFromQuoteLine(
          {
            ...baseDto,
            ticketRel: 'DF10-REL-0001',
            relationAuthorizationToken: 'tok-rel-001',
          },
          baseUser,
          null,
        ),
      'RELATED_TICKET_CLIENT_MISMATCH',
    );
  });

  it('crea contramovimiento relacionado sin heredar ORD', async () => {
    const iord = 'DF01131939999';
    relationAuthStore.validate.mockReturnValue({
      supervisorUserId: 77,
      requestedByUserId: baseUser.sub,
    });
    dataSource.query
      .mockResolvedValueOnce([
        {
          ID: baseDto.ticketId,
          IDFOL: baseDto.idfol,
          UPC: '750000000001',
          ART: baseDto.art,
          DES: baseDto.descArt,
          CTD: baseDto.ctd,
          PVTA: 100,
          PVTAT: 100,
          ORD: null,
          IDDEV: null,
          CTDD: null,
          CTDDF: null,
          TICKET_REL: null,
        },
      ])
      .mockResolvedValueOnce([{ USERNAME: 'opv_demo' }]);
    queryRunner.query
      .mockResolvedValueOnce(mutexRows(baseDto.idfol, 'DF10-REL-0002'))
      .mockResolvedValueOnce([ticketLineRow()])
      .mockResolvedValueOnce([{SUC:'DF01',AUT:'CP',ESTA:'PENDIENTE',ORD:null}])
      .mockResolvedValueOnce([{SUC:'DF01'}])
      .mockResolvedValueOnce([{ ID: 'linea-rel-ok' }])
      .mockResolvedValueOnce([{ IORD: iord }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IORD: iord, IDFOL: baseDto.idfol }])
      .mockResolvedValueOnce([{ IORDP: `1${iord}`, IORD: iord, JOB: 'OD' }]);

    const result = await service.createFromQuoteLine(
      {
        ...baseDto,
        ticketRel: 'DF10-REL-0002',
        relationAuthorizationToken: 'tok-rel-002',
      },
      baseUser,
      null,
    );

    expect(result.created).toBe(true);
    const mutexCall = queryRunner.query.mock.calls.find(([sql]) =>
      String(sql).includes('sp_ps_folio_mutex_acquire_set'),
    );
    expect(mutexCall?.[1]).toEqual([
      1,
      baseDto.idfol,
      0,
      null,
      2,
      'DF10-REL-0002',
      0,
      null,
    ]);
    const lockedLineIndex = queryRunner.query.mock.calls.findIndex(([sql]) =>
      String(sql).includes('PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)'),
    );
    const insertCall = queryRunner.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO dbo.PV_TICKET_LOG'),
    );
    expect(insertCall).toBeDefined();
    expect(lockedLineIndex).toBeGreaterThanOrEqual(0);
    expect(queryRunner.query.mock.calls.indexOf(insertCall!)).toBeGreaterThan(
      lockedLineIndex,
    );
    const lineUpdateCall = queryRunner.query.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE dbo.PV_TICKET_LOG'),
    );
    const mutexIndex = queryRunner.query.mock.calls.indexOf(mutexCall!);
    const updateIndex = queryRunner.query.mock.calls.indexOf(lineUpdateCall!);
    const insertIndex = queryRunner.query.mock.calls.indexOf(insertCall!);
    expect(mutexIndex).toBeLessThan(lockedLineIndex);
    expect(updateIndex).toBeGreaterThan(lockedLineIndex);
    expect(insertIndex).toBeGreaterThan(updateIndex);
    expect(String(lineUpdateCall?.[0])).toContain(
      "IF @@ROWCOUNT <> 1 THROW 51080, 'PV_TICKET_LOG_ROW_CONFLICT'",
    );
    expect(String(insertCall?.[0])).toContain('NULL,');
    expect(insertCall?.[1]).not.toContain(iord);
  });
});

async function assertErrorCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
) {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const response = (error as HttpException).getResponse() as Record<
      string,
      unknown
    >;
    expect(response.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected HttpException with code ${expectedCode}`);
}
