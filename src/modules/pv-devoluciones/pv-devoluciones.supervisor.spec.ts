import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { PvDevolucionesService } from './pv-devoluciones.service';

interface SupervisorRow {
  IDUSUARIO: number;
  USERNAME: string;
  PASSWORD_HASH: string;
  SUC: string;
  ROLE_CODE: string;
}

interface SupervisorAuthorization {
  idUsuario: number;
  username: string;
  roleCode: string;
  suc: string | null;
}

interface SupervisorService {
  validateSupervisor(
    password: string,
    executor: {
      query: (statement: string) => Promise<SupervisorRow[]>;
    },
  ): Promise<SupervisorAuthorization>;
}

describe('PvDevolucionesService supervisor authorization', () => {
  const service = () =>
    new PvDevolucionesService(
      {} as DataSource,
      {} as AuditService,
      { get: jest.fn() } as unknown as ConfigService,
      {} as never,
    );

  it('valida contraseña solo entre cuentas activas SUPERPV', async () => {
    const passwordHash = await bcrypt.hash('clave-supervisor', 4);
    const operator: SupervisorRow = {
      IDUSUARIO: 5003,
      USERNAME: '5001',
      PASSWORD_HASH: passwordHash,
      SUC: 'DF01',
      ROLE_CODE: 'jefope',
    };
    const supervisor: SupervisorRow = {
      IDUSUARIO: 10003,
      USERNAME: '5036',
      PASSWORD_HASH: passwordHash,
      SUC: 'DF01',
      ROLE_CODE: 'SUPERPV',
    };
    let statementUsed = '';
    const queryMock = jest.fn((statement: string) => {
      statementUsed = statement;
      return Promise.resolve(
        statement.includes(
          "AND UPPER(LTRIM(RTRIM(ISNULL(r.CODIGO, '')))) = 'SUPERPV'",
        )
          ? [supervisor]
          : [operator, supervisor],
      );
    });
    const instance = service() as unknown as SupervisorService;

    const authorizedBy = await instance.validateSupervisor('clave-supervisor', {
      query: queryMock,
    });

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(statementUsed).toContain(
      "WHERE UPPER(ISNULL(u.ESTATUS, '')) = 'ACTIVO'",
    );
    expect(statementUsed).toContain(
      "AND UPPER(LTRIM(RTRIM(ISNULL(r.CODIGO, '')))) = 'SUPERPV'",
    );
    expect(authorizedBy).toEqual({
      idUsuario: 10003,
      username: '5036',
      roleCode: 'SUPERPV',
      suc: 'DF01',
    });
  });

  it('rechaza contraseña que no corresponde a supervisor activo', async () => {
    const query = jest.fn().mockResolvedValue<SupervisorRow[]>([
      {
        IDUSUARIO: 10003,
        USERNAME: '5036',
        PASSWORD_HASH: await bcrypt.hash('otra-clave', 4),
        SUC: 'DF01',
        ROLE_CODE: 'SUPERPV',
      },
    ]);
    const instance = service() as unknown as SupervisorService;

    await expect(
      instance.validateSupervisor('clave-incorrecta', { query }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
