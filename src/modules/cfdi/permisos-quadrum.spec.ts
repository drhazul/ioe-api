import { ConfigService } from '@nestjs/config';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { assertOperacionQuadrum } from './quadrum-config';
import { CsdRepositorio } from './csd.repositorio';
import { DataSource } from 'typeorm';
import { CfdiAccessGuard } from './cfdi-access.guard';
import { CfdiSucursalGuard } from './cfdi-sucursal.guard';
import { CfdiController } from './cfdi.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

const config = new ConfigService({
  QUADRUM_ENDPOINT: 'https://ws.cfdiquadrum.com.mx/timbrar',
  QUADRUM_CANCELAR_ENDPOINT: 'https://ws.cfdiquadrum.com.mx/cancelar',
  QUADRUM_PRODUCCION_HABILITADA: true,
});
const rfc = 'JIGE810809HI4';

it('aplica permisos independientes por operación y niega ausencia', () => {
  const permisos = {
    factura: true,
    notaCredito: false,
    complementoPago: false,
  };
  expect(() =>
    assertOperacionQuadrum(config, rfc, 'FACTURA', permisos),
  ).not.toThrow();
  expect(() =>
    assertOperacionQuadrum(config, rfc, 'NOTA_CREDITO', permisos),
  ).toThrow(ForbiddenException);
  expect(() =>
    assertOperacionQuadrum(config, rfc, 'COMPLEMENTO_PAGO', permisos),
  ).toThrow(ForbiddenException);
  expect(() => assertOperacionQuadrum(config, rfc, 'FACTURA', null)).toThrow(
    ForbiddenException,
  );
});

it('la renovación transfiere los permisos de la fila previamente activa', async () => {
  const query = jest.fn().mockResolvedValueOnce([{ existe: 1 }]);
  const manager = {
    query: jest
      .fn()
      .mockResolvedValueOnce([{ factura: true, nota: false, pago: true }])
      .mockResolvedValue([]),
  };
  const ds = {
    query,
    transaction: (fn: (m: typeof manager) => unknown) => fn(manager),
  };
  const repo = new CsdRepositorio(ds as unknown as DataSource);
  await repo.guardar({
    rfc,
    noCertificado: 'nuevo',
    regimenFiscal: '612',
    codigoPostal: '91700',
    cer: Buffer.alloc(1),
    llave: Buffer.alloc(1),
    passwordCifrada: 'x',
    vigenciaDesde: new Date(),
    vigenciaHasta: new Date(),
  });
  expect(manager.query).toHaveBeenLastCalledWith(
    expect.stringContaining('QUADRUM_FACTURA_HABILITADA=@2'),
    [rfc, 'nuevo', true, false, true],
  );
});

it('exige lectura CRUD y permite folio de otra sucursal con RFC documental válido', async () => {
  const user = { sub: 123, roleId: 8002, username: 'TEST', suc: 'DF01' };
  const handler = CfdiController.prototype.probar;
  const request = {
    user,
    method: 'POST',
    params: { idFol: 'DF06-20261001-VF-0007' },
  };
  const context = {
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const getEffectiveCrudPermissions = jest
    .fn()
    .mockResolvedValueOnce({ canRead: false })
    .mockResolvedValueOnce({ canRead: true });
  const query = jest
    .fn()
    .mockResolvedValue([{ RFC_EMISOR: 'JIFJ4704238T5' }]);
  const accessGuard = new CfdiAccessGuard({
    getEffectiveCrudPermissions,
  } as never);
  const sucursalGuard = new CfdiSucursalGuard({ query } as unknown as DataSource);

  expect(Reflect.getMetadata(GUARDS_METADATA, CfdiController)).toEqual([
    JwtAuthGuard,
    CfdiAccessGuard,
    CfdiSucursalGuard,
  ]);
  await expect(accessGuard.canActivate(context)).rejects.toThrow(/permiso/);
  expect(query).not.toHaveBeenCalled();

  await expect(accessGuard.canActivate(context)).resolves.toBe(true);
  await expect(sucursalGuard.canActivate(context)).resolves.toBe(true);
  expect(getEffectiveCrudPermissions).toHaveBeenLastCalledWith(
    user,
    'FACTURA_QUADRUM',
    'cfdi',
    true,
  );
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining('WHERE IDFOL=@0'),
    ['DF06-20261001-VF-0007'],
  );
  expect(query.mock.calls[0][0]).not.toContain('USR_MOD_SUC');
});
