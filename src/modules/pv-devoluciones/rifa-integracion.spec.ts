import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { prepararRifaDevolucion } from '../promociones/rifa-devolucion';
import { PvDevolucionesService } from './pv-devoluciones.service';

jest.mock('../promociones/rifa-devolucion', () => ({
  prepararRifaDevolucion: jest.fn().mockResolvedValue([]),
}));

describe('integración transaccional de rifa en devolución', () => {
  const context = { idfolOrig: 'VF-1', tipotran: 'VF', rqfacDefault: true };
  const service = (enabled: boolean) =>
    new PvDevolucionesService(
      {} as DataSource,
      {} as AuditService,
      {
        get: jest.fn((key: string) => ({DB_HOST:'172.16.100.40',DB_PORT:1434,DB_NAME:'IOEDESARROLLO',NODE_ENV:'development',IOE_RIFA_DEVOLUCION_HABILITADA:enabled} as Record<string,unknown>)[key]),
      } as unknown as ConfigService,
      {} as never,
    ) as any;
  beforeEach(() => jest.clearAllMocks());

  it('desactivada no ejecuta consultas ni llama al adaptador', async () => {
    const executor = { query: jest.fn() };
    await service(false).aplicarRifaDevolucion(executor, context, 'DEV-1');
    expect(executor.query).not.toHaveBeenCalled();
    expect(prepararRifaDevolucion).not.toHaveBeenCalled();
  });

  it('usa fecha y sucursal de venta para IVA y mismo ejecutor transaccional', async () => {
    const executor = {
      query: jest
        .fn()
        .mockResolvedValueOnce([
          {
            BASE_DATOS: 'IOEDESARROLLO',
            SUC_ORIGEN: '01',
            FECHA_COMERCIAL: '2026-12-01',
          },
        ])
        .mockResolvedValueOnce([{ IVA_INTEGRADO: -1 }]),
    };
    await service(true).aplicarRifaDevolucion(executor, context, 'DEV-1');
    expect(executor.query.mock.calls[1][1]).toEqual(['01']);
    expect(prepararRifaDevolucion).toHaveBeenCalledWith(executor, {
      idfolOrigen: 'VF-1',
      idfolDevolucion: 'DEV-1',
      fechaComercial: '2026-12-01',
      tipoOriginal: 'VF',
      ivaIntegradoOriginal: -1,
      requiereFacturaOriginal: true,
    });
  });

  it('rechaza otra base antes de consultar IVA o modificar folios', async () => {
    const executor = {
      query: jest
        .fn()
        .mockResolvedValue([
          {
            BASE_DATOS: 'IOELOCAL',
            SUC_ORIGEN: '01',
            FECHA_COMERCIAL: '2026-12-01',
          },
        ]),
    };
    await expect(
      service(true).aplicarRifaDevolucion(executor, context, 'DEV-1'),
    ).rejects.toThrow('RIFA_DEVOLUCION_CONTEXTO_NO_DISPONIBLE');
    expect(executor.query).toHaveBeenCalledTimes(1);
    expect(prepararRifaDevolucion).not.toHaveBeenCalled();
  });
});
