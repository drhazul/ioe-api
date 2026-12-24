import { PvDevolucionesService } from './pv-devoluciones.service';

it('revierte la creación del folio si no se pueden preparar sus líneas', async () => {
  const events: string[] = [];
  const runner: any = {
    isTransactionActive: false,
    connect: jest.fn(), release: jest.fn(),
    startTransaction: jest.fn(async () => { events.push('begin'); runner.isTransactionActive = true; }),
    commitTransaction: jest.fn(async () => { events.push('commit'); runner.isTransactionActive = false; }),
    rollbackTransaction: jest.fn(async () => { events.push('rollback'); runner.isTransactionActive = false; }),
  };
  const service: any = new PvDevolucionesService({ createQueryRunner: () => runner } as any, {} as any, { get: jest.fn() } as any, {} as any);
  service.alcance = jest.fn().mockResolvedValue({});
  service.ensureStagingTable = jest.fn();
  service.ensureFacturacionTable = jest.fn();
  service.validateSupervisor = jest.fn().mockResolvedValue({ idUsuario: 1 });
  service.loadFolio = jest.fn(async () => { events.push('load'); return { suc: 'DF01', aut: 'CA', clien: 123 }; });
  service.assertFolioOriginalDevolvible = jest.fn();
  service.assertUserSucAccess = jest.fn();
  service.assertFolioNoFacturado = jest.fn();
  service.generateFolioWithProcedure = jest.fn(async () => { events.push('create'); return 'DF01-TEST'; });
  service.prepareDevolucionHeader = jest.fn();
  service.seedStagingLines = jest.fn().mockResolvedValue(0);
  await expect(service.create({ idfolOrig: 'DF01-ORIG', authPassword: 'test' }, { sub: 1, username: '5001' }, null)).rejects.toThrow();
  expect(events).toEqual(['begin', 'load', 'create', 'rollback']);
  expect(runner.commitTransaction).not.toHaveBeenCalled();
});
