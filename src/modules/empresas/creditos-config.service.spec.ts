import { ConflictException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import { CreditosConfigService } from './creditos-config.service';
import {
  CreditosConfigDto,
  CreditosSucursalConfigDto,
} from './dto/creditos-config.dto';

describe('Configuración persistente de créditos', () => {
  const admin = { sub: 7, username: 'QA', roleId: 0 } as JwtPayload;
  const originalAdminRoleIds = process.env.ADMIN_ROLE_IDS;
  const originalAdminRoleId = process.env.ADMIN_ROLE_ID;
  const originalAdminNiveles = process.env.ADMIN_NIVELES;
  const originalAdminNivel = process.env.ADMIN_NIVEL;
  let query: jest.Mock;
  let service: CreditosConfigService;
  beforeEach(() => {
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
    query = jest.fn().mockResolvedValue([]);
    service = new CreditosConfigService({ query } as unknown as DataSource);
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

  it('niega lectura y escritura a operador antes de consultar SQL', async () => {
    const operator = { ...admin, roleId: 4 };
    await expect(service.get(1, operator)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.set(1, {} as CreditosConfigDto, operator),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.setSucursal(1, 'DF01', {} as CreditosSucursalConfigDto, operator),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });

  it('usa el mismo allowlist configurable de AdminOnlyGuard', async () => {
    process.env.ADMIN_ROLE_IDS = '1';
    const configuredAdmin = { ...admin, roleId: 1 } as JwtPayload;
    await expect(
      service.set(
        1,
        {
          modo: 'EMPRESA',
          permitir: false,
          version: '0000000000000102',
        },
        configuredAdmin,
      ),
    ).resolves.toEqual({ ok: true });
    expect(query).toHaveBeenCalledTimes(1);
    await expect(service.get(1, admin)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('envía versión binaria y actor autenticado, preservando null para heredar', async () => {
    await service.setSucursal(
      1,
      'DF01',
      { permitir: null, version: '0000000000000102' },
      admin,
    );
    expect(query.mock.calls[0][1]).toEqual([
      1,
      'DF01',
      null,
      Buffer.from('0000000000000102', 'hex'),
      '7:QA',
    ]);
  });

  it.each([53403, 53405, 53406])(
    'conflicto SQL %s produce HTTP 409',
    async (number) => {
      query.mockRejectedValue({ driverError: { number } });
      await expect(
        service.set(
          1,
          { modo: 'EMPRESA', permitir: false, version: '0000000000000102' },
          admin,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    },
  );

  it('no inicializa silenciosamente empresa sin regla', async () => {
    query.mockResolvedValue([{ reglas: '[]', sucursales: '[]' }]);
    await expect(service.get(2, admin)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('DTO acepta false/null y rechaza omisión, cadenas y versiones incompletas', async () => {
    for (const permitir of [false, true, null]) {
      expect(
        await validate(
          plainToInstance(CreditosSucursalConfigDto, {
            permitir,
            version: '0000000000000102',
          }),
        ),
      ).toHaveLength(0);
    }
    for (const payload of [
      { version: '0000000000000102' },
      { permitir: 'false', version: '0000000000000102' },
      { permitir: false, version: '01' },
    ]) {
      expect(
        (await validate(plainToInstance(CreditosSucursalConfigDto, payload)))
          .length,
      ).toBeGreaterThan(0);
    }
    expect(
      (
        await validate(
          plainToInstance(CreditosConfigDto, {
            permitir: null,
            modo: 'EMPRESA',
            version: '0000000000000102',
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});
