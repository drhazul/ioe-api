import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { PagosServiciosService } from '../modules/pagos-servicios/pagos-servicios.service';
import { PvDevolucionesService } from '../modules/pv-devoluciones/pv-devoluciones.service';

const serviceFactories = [
  ['Pago de Servicios', () => Object.create(PagosServiciosService.prototype)],
  ['Devoluciones', () => Object.create(PvDevolucionesService.prototype)],
] as const;

function sqlFailure(number: number, message: string): QueryFailedError {
  return new QueryFailedError('UPDATE dbo.PV_CTR_FOL_ASVR', [], {
    number,
    message,
  } as any);
}

describe.each(serviceFactories)('%s: clasificación de fallas SQL', (_name, makeService) => {
  const mapError = (error: QueryFailedError) =>
    (makeService() as any).mapError(error, 'No se pudo completar la operación');

  it('no presenta una falla SQL de infraestructura como error del usuario ni expone SQL', () => {
    const mapped = mapError(sqlFailure(1934, 'SET QUOTED_IDENTIFIER failed'));
    expect(mapped).toBeInstanceOf(InternalServerErrorException);
    expect(mapped.getStatus()).toBe(500);
    expect(mapped.message).not.toContain('QUOTED_IDENTIFIER');
  });

  it('conserva errores de negocio definidos por procedimientos como 4xx', () => {
    const mapped = mapError(sqlFailure(50001, 'La sucursal no está autorizada'));
    expect(mapped).toBeInstanceOf(BadRequestException);
    expect(mapped.getStatus()).toBe(400);
    expect(mapped.message).toContain('La sucursal no está autorizada');
  });

  it('clasifica una colisión de clave como conflicto', () => {
    const mapped = mapError(sqlFailure(2627, 'Violation of UNIQUE KEY constraint'));
    expect(mapped).toBeInstanceOf(ConflictException);
    expect(mapped.getStatus()).toBe(409);
    expect(mapped.message).not.toContain('UNIQUE KEY');
  });
});
