import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import { CreateEntidadFiscalSucursalDto } from './dto/create-entidad-fiscal-sucursal.dto';
import { UpdateEntidadFiscalDto } from './dto/update-entidad-fiscal.dto';
import { EntidadesFiscalesService } from './entidades-fiscales.service';

describe('EntidadesFiscalesService', () => {
  const admin = { sub: 1, username: 'ADMIN', roleId: 0 } as JwtPayload;
  const originalAdminRoleIds = process.env.ADMIN_ROLE_IDS;
  const originalAdminRoleId = process.env.ADMIN_ROLE_ID;
  const originalAdminNiveles = process.env.ADMIN_NIVELES;
  const originalAdminNivel = process.env.ADMIN_NIVEL;
  let dbQuery: jest.Mock;
  let txQuery: jest.Mock;
  let service: EntidadesFiscalesService;

  beforeEach(() => {
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
    dbQuery = jest.fn().mockResolvedValue([]);
    txQuery = jest.fn().mockResolvedValue([]);
    const manager = { query: txQuery } as unknown as EntityManager;
    const db = {
      query: dbQuery,
      transaction: (work: (manager: EntityManager) => unknown) => work(manager),
    } as unknown as DataSource;
    service = new EntidadesFiscalesService(db);
  });

  afterAll(() => {
    if (originalAdminRoleIds === undefined) delete process.env.ADMIN_ROLE_IDS;
    else process.env.ADMIN_ROLE_IDS = originalAdminRoleIds;
    if (originalAdminRoleId === undefined) delete process.env.ADMIN_ROLE_ID;
    else process.env.ADMIN_ROLE_ID = originalAdminRoleId;
    if (originalAdminNiveles === undefined) delete process.env.ADMIN_NIVELES;
    else process.env.ADMIN_NIVELES = originalAdminNiveles;
    if (originalAdminNivel === undefined) delete process.env.ADMIN_NIVEL;
    else process.env.ADMIN_NIVEL = originalAdminNivel;
  });

  it('niega consulta y cambios a cualquier rol no configurado como ADMIN', async () => {
    const operator = { ...admin, roleId: 4 };
    await expect(service.list(operator)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.create(
        { rfc: 'QWEX900101AAA', tipoPersona: 'FISICA' },
        operator,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dbQuery).not.toHaveBeenCalled();
    expect(txQuery).not.toHaveBeenCalled();
  });

  it('usa el mismo allowlist configurable de AdminOnlyGuard', async () => {
    process.env.ADMIN_ROLE_IDS = '1';
    const configuredAdmin = { ...admin, roleId: 1 } as JwtPayload;
    await expect(service.list(configuredAdmin)).resolves.toBeDefined();
    await expect(service.list(admin)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('no permite validar entidad sin nombre legal, regimen, CP y evidencia', async () => {
    txQuery.mockResolvedValueOnce([
      {
        idEntidadFiscal: 3,
        rfc: 'QWEX900101AAA',
        tipoPersona: 'FISICA',
        nombreLegal: null,
        regimenFiscal: null,
        cpFiscal: null,
        domicilioFiscal: null,
        estadoValidacion: 'PENDIENTE',
        referenciaValidacion: null,
      },
    ]);
    const dto: UpdateEntidadFiscalDto = { estadoValidacion: 'VALIDADA' };

    await expect(service.update(3, dto, admin)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(txQuery).toHaveBeenCalledTimes(1);
  });

  it('no acepta dos vinculos pendientes para misma entidad y sucursal', async () => {
    txQuery
      .mockResolvedValueOnce([
        { idEntidadFiscal: 3, estadoValidacion: 'PENDIENTE' },
      ])
      .mockResolvedValueOnce([{ SUC: 'DF01' }])
      .mockResolvedValueOnce([{ idRelacion: 9 }]);
    const dto: CreateEntidadFiscalSucursalDto = { suc: 'df01' };

    await expect(service.linkSucursal(3, dto, admin)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(txQuery).toHaveBeenCalledTimes(3);
  });

  it('normaliza sucursal y crea relacion pendiente sin marcarla validada', async () => {
    txQuery
      .mockResolvedValueOnce([
        { idEntidadFiscal: 3, estadoValidacion: 'PENDIENTE' },
      ])
      .mockResolvedValueOnce([{ SUC: 'DF01' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ idRelacion: 22 }])
      .mockResolvedValueOnce([]);

    const result = await service.linkSucursal(3, { suc: ' df01 ' }, admin);

    expect(result).toEqual({
      idRelacion: 22,
      suc: 'DF01',
      estadoValidacion: 'PENDIENTE',
    });
    expect(txQuery.mock.calls[3][1]).toEqual([3, 'DF01', null, '1:ADMIN']);
    expect(txQuery.mock.calls[4][1][3]).toBe(
      JSON.stringify({ fields: ['suc'] }),
    );
  });
});
