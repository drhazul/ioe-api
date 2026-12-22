import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { PvDevolucionesService } from './pv-devoluciones.service';

describe('PvDevolucionesService', () => {
  const buildService = () =>
    new PvDevolucionesService(
      {} as DataSource,
      {} as AuditService,
      { get: jest.fn() } as unknown as ConfigService,
      {} as never,
    );

  it('normaliza TARJETA CREDITO como forma valida de devolucion', () => {
    const service = buildService() as unknown as {
      normalizeFormas: (
        items: Array<{ form: string; impp: number; aut?: string }>,
      ) => unknown[];
    };

    expect(
      service.normalizeFormas([
        { form: 'Tarjeta Credito', impp: 359, aut: '702378' },
      ]),
    ).toEqual([{ form: 'TARJETA CREDITO', impp: 359, aut: '702378' }]);
  });

  it('no cae a EFECTIVO cuando no puede resolver formas del ticket origen', async () => {
    const service = buildService() as unknown as {
      loadFormaOrigenBuckets: jest.Mock;
      suggestFormasPago: (
        executor: { query: jest.Mock },
        idfolOrig: string,
        idfolDev: string,
        total: number,
      ) => Promise<unknown[]>;
    };
    service.loadFormaOrigenBuckets = jest.fn().mockResolvedValue([]);

    await expect(
      service.suggestFormasPago(
        { query: jest.fn() },
        'DF06-20260706-VF-0020',
        'DF06-20260706-DVF-0027',
        359,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('mutex de folios en devoluciones', () => {
    const user = {
      sub: 10,
      roleId: 2,
      username: 'OPV01',
      suc: 'DF01',
    } as any;
    const context = {
      idfolDev: 'DF01-20261220-DVF-0001',
      idfolInicial: 'DF01-20261220-DVF-0001',
      idfolOrig: 'DF01-20261220-VF-0001',
      suc: 'DF01',
      clien: 2,
      autDev: 'DVF',
      autOrig: 'VF',
      estaDev: 'PENDIENTE',
      rqfacDefault: false,
      tipotran: 'VF' as const,
      origenAut: 'VF' as const,
      opv: 'OPV01',
      opvm: 'OPV01',
    };
    const visibleFolio = 'DF01-20261220-VF-0002';

    const preContext = {
      idfolDev: context.idfolDev,
      idfolInicial: context.idfolInicial,
      idfolOrig: context.idfolOrig,
      suc: context.suc,
      tipotran: context.tipotran,
    };
    const finalizedAt = new Date('2026-12-20T12:00:00.000Z');

    const buildHarness = (options: {
      devExists?: number;
      origExists?: number;
      lockedContext?: Record<string, unknown>;
      visibleCurrent?: string;
      mutexError?: unknown;
    } = {}) => {
      const events: string[] = [];
      const queryRunner = {
        connect: jest.fn().mockResolvedValue(undefined),
        startTransaction: jest.fn().mockResolvedValue(undefined),
        query: jest.fn(async (sql: string, params: unknown[] = []) => {
          if (sql.includes('sp_ps_folio_mutex_acquire_set')) {
            events.push('mutex-set');
            if (options.mutexError) throw options.mutexError;
            const requestIds = params.filter(
              (_value, index) => index % 4 === 0,
            ) as number[];
            return requestIds.map((requestId) => ({
              REQUEST_ID: requestId,
              IDFOL_CURRENT:
                requestId === 1
                  ? context.idfolDev
                  : requestId === 2
                    ? context.idfolOrig
                    : options.visibleCurrent ?? context.idfolDev,
              IDFOL_INITIAL:
                requestId === 1
                  ? context.idfolInicial
                  : requestId === 2
                    ? context.idfolOrig
                    : context.idfolInicial,
              EXISTIA:
                requestId === 1
                  ? options.devExists ?? 1
                  : requestId === 2
                    ? options.origExists ?? 1
                    : 1,
            }));
          }
          events.push('query');
          return [];
        }),
        commitTransaction: jest.fn().mockResolvedValue(undefined),
        rollbackTransaction: jest.fn().mockResolvedValue(undefined),
        release: jest.fn().mockResolvedValue(undefined),
        isTransactionActive: true,
      };
      const access = {
        getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
          canRead: true,
          canCreate: true,
          canUpdate: true,
          canDelete: true,
        }),
        getUserBranchScope: jest.fn().mockResolvedValue({
          accesoTotal: false,
          sucursales: ['DF01'],
        }),
      };
      const audit = { log: jest.fn().mockResolvedValue(undefined) };
      const service = new PvDevolucionesService(
        { createQueryRunner: jest.fn(() => queryRunner) } as any,
        audit as any,
        { get: jest.fn() } as any,
        access as any,
      );
      const lockedContext = {
        ...context,
        ...(options.lockedContext ?? {}),
      };
      jest
        .spyOn(service as any, 'readDevolucionMutexContext')
        .mockImplementation(async () => {
          events.push('pre-context');
          return preContext;
        });
      jest
        .spyOn(service as any, 'loadDevolucionContext')
        .mockImplementation(
          async (_executor: unknown, _idfolDev: string, withLock = false) => {
            events.push(withLock ? 'context-locked' : 'unexpected-context-read');
            return lockedContext;
          },
        );
      jest
        .spyOn(service as any, 'loadSqlProcessNow')
        .mockImplementation(async () => {
          events.push('process-now');
          return finalizedAt;
        });
      jest
        .spyOn(service as any, 'generateNextVisibleFolio')
        .mockImplementation(async () => {
          events.push('reserve-visible');
          return { idfol: visibleFolio, consec: 2 };
        });
      jest
        .spyOn(service as any, 'ensureStagingTable')
        .mockImplementation(async () => {
          events.push('ensure-staging');
        });
      jest
        .spyOn(service as any, 'ensureFacturacionTable')
        .mockImplementation(async () => {
          events.push('ensure-facturacion');
        });

      return {
        service,
        queryRunner,
        events,
        context,
        preContext,
        visibleFolio,
      };
    };

    it('adquiere set con candidato antes del contexto con row locks', async () => {
      const { service, queryRunner, events, context } = buildHarness();
      jest
        .spyOn(service as any, 'assertDevolucionEditable')
        .mockImplementation(() => {
          events.push('editable');
          throw new ConflictException('STOP_AFTER_LOCK_CHECK');
        });

      await expect(
        service.pagoFinalizar(
          context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).rejects.toMatchObject({ status: 409 });

      expect(events).toEqual([
        'pre-context',
        'process-now',
        'reserve-visible',
        'mutex-set',
        'ensure-staging',
        'ensure-facturacion',
        'context-locked',
        'editable',
      ]);
      expect(queryRunner.query.mock.calls[0][1]).toEqual([
        1,
        context.idfolDev,
        0,
        null,
        2,
        context.idfolOrig,
        0,
        null,
        3,
        visibleFolio,
        1,
        context.idfolDev,
      ]);
      expect(
        queryRunner.query.mock.calls.filter(([sql]) =>
          sql.includes('sp_ps_folio_mutex_acquire_set'),
        ),
      ).toHaveLength(1);
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    });

    it('exige folio origen existente antes de releer contexto bajo lock', async () => {
      const { service, events, context } = buildHarness({ origExists: 0 });

      await expect(
        service.pagoFinalizar(
          context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(events).toEqual([
        'pre-context',
        'process-now',
        'reserve-visible',
        'mutex-set',
      ]);
    });

    it('rechaza si origen cambia entre prelectura y contexto bloqueado', async () => {
      const { service, events, context } = buildHarness({
        lockedContext: { idfolOrig: 'DF01-20261220-VF-0099' },
      });
      const editable = jest.spyOn(service as any, 'assertDevolucionEditable');

      await expect(
        service.pagoFinalizar(
          context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(events).toContain('mutex-set');
      expect(events).toContain('context-locked');
      expect(editable).not.toHaveBeenCalled();
    });

    const stubCompleteFinalize = (harness: ReturnType<typeof buildHarness>) => {
      const service = harness.service as any;
      const asyncMethods = [
        'assertDevolucionEditable',
        'assertFolioNoFacturado',
        'validateSelectedLines',
        'assertPartialRefundPolicy',
        'assertFormasPagoContraOrigen',
        'applyActArt',
        'regenerateTicketDevolucion',
        'rewriteFormasPagoDevolucion',
        'registerCtasMovimientos',
        'updateOrdsAnuladas',
        'updateDevolucionHeaderFinal',
        'aplicarRifaDevolucion',
        'pruneFacturacionDevolucionArtifacts',
        'executeMb51Transmission',
      ];
      for (const method of asyncMethods) {
        jest.spyOn(service, method).mockResolvedValue(undefined);
      }
      jest.spyOn(service, 'insertFactIdfolDev').mockImplementation(async () => {
        harness.events.push('first-business-write');
      });
      jest.spyOn(service, 'loadStagingLines').mockResolvedValue([{ ctdd: 1 }]);
      jest.spyOn(service, 'loadIvaIntegrado').mockResolvedValue(0);
      jest.spyOn(service, 'calculateTotalBase').mockReturnValue(10);
      jest.spyOn(service, 'calculateTotals').mockReturnValue({
        subtotal: 10,
        iva: 0,
        total: 10,
        totalBase: 10,
        ivaIntegrado: 0,
        tipotran: 'VF',
        rqfac: false,
      });
      jest.spyOn(service, 'syncFacturacionFolioOrigen').mockResolvedValue(null);
      jest
        .spyOn(service, 'switchDevolucionVisibleFolio')
        .mockImplementation(async () => {
          harness.events.push('switch-visible');
        });
    };

    it('reserva candidato bloqueado antes de la primera escritura de devolución', async () => {
      const harness = buildHarness();
      stubCompleteFinalize(harness);

      await expect(
        harness.service.pagoFinalizar(
          harness.context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).resolves.toMatchObject({ idfolDev: harness.visibleFolio, status: 'PAGADO' });

      const mutexIndex = harness.events.indexOf('mutex-set');
      const generationIndex = harness.events.indexOf('reserve-visible');
      const firstWriteIndex = harness.events.indexOf('first-business-write');
      const switchIndex = harness.events.indexOf('switch-visible');
      expect(generationIndex).toBeLessThan(mutexIndex);
      expect(mutexIndex).toBeLessThan(firstWriteIndex);
      expect(firstWriteIndex).toBeLessThan(switchIndex);
      expect(
        harness.queryRunner.query.mock.calls.filter(([sql]) =>
          sql.includes('sp_ps_folio_mutex_acquire_set'),
        ),
      ).toHaveLength(1);
    });

    it('rechaza candidato visible que ya resuelve a folio ajeno', async () => {
      const harness = buildHarness({
        visibleCurrent: 'DF02-20261220-VF-0002',
      });
      stubCompleteFinalize(harness);

      await expect(
        harness.service.pagoFinalizar(
          harness.context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(harness.events).toContain('mutex-set');
      expect(harness.events).not.toContain('context-locked');
      expect(harness.events).not.toContain('switch-visible');
    });

    it('traduce colisión del helper de folio visible a conflicto', async () => {
      const harness = buildHarness({
        mutexError: Object.assign(
          new Error('IDFOL y el IDFOLINICIAL propuesto resuelven folios distintos'),
          { number: 57505 },
        ),
      });
      stubCompleteFinalize(harness);

      await expect(
        harness.service.pagoFinalizar(
          harness.context.idfolDev,
          { formas: [{ form: 'EFECTIVO', impp: 10 }] } as any,
          user,
          null,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(harness.events).toContain('mutex-set');
      expect(harness.events).not.toContain('switch-visible');
    });

  });

  describe('mutadores de detalle con mutex', () => {
    const user = {
      sub: 10,
      roleId: 2,
      username: 'OPV01',
      suc: 'DF01',
    } as any;
    const context = {
      idfolDev: 'DF01-20261220-DVF-0001',
      idfolInicial: 'DF01-20261220-DVF-0001',
      idfolOrig: 'DF01-20261220-VF-0001',
      suc: 'DF01',
      clien: 2,
      autDev: 'DVF',
      autOrig: 'VF',
      estaDev: 'PENDIENTE',
      rqfacDefault: false,
      tipotran: 'VF' as const,
      origenAut: 'VF' as const,
      opv: 'OPV01',
      opvm: 'OPV01',
    };

    const buildHarness = () => {
      const events: string[] = [];
      const queryRunner = {
        connect: jest.fn().mockResolvedValue(undefined),
        startTransaction: jest.fn().mockResolvedValue(undefined),
        query: jest.fn(async (sql: string) => {
          if (sql.includes('sp_ps_folio_mutex_acquire_set')) {
            events.push('mutex-set');
            return [
              {
                REQUEST_ID: 1,
                IDFOL_CURRENT: context.idfolDev,
                IDFOL_INITIAL: context.idfolInicial,
                EXISTIA: 1,
              },
              {
                REQUEST_ID: 2,
                IDFOL_CURRENT: context.idfolOrig,
                IDFOL_INITIAL: context.idfolOrig,
                EXISTIA: 1,
              },
            ];
          }
          events.push('query');
          return [];
        }),
        commitTransaction: jest.fn().mockResolvedValue(undefined),
        rollbackTransaction: jest.fn().mockResolvedValue(undefined),
        release: jest.fn().mockResolvedValue(undefined),
        isTransactionActive: true,
      };
      const access = {
        getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
          canRead: true,
          canCreate: true,
          canUpdate: true,
          canDelete: true,
        }),
        getUserBranchScope: jest.fn().mockResolvedValue({
          accesoTotal: false,
          sucursales: ['DF01'],
        }),
      };
      const audit = { log: jest.fn().mockResolvedValue(undefined) };
      const service = new PvDevolucionesService(
        { createQueryRunner: jest.fn(() => queryRunner) } as any,
        audit as any,
        { get: jest.fn() } as any,
        access as any,
      );
      jest
        .spyOn(service as any, 'readDevolucionMutexContext')
        .mockImplementation(async () => {
          events.push('pre-context');
          return {
            idfolDev: context.idfolDev,
            idfolInicial: context.idfolInicial,
            idfolOrig: context.idfolOrig,
            suc: context.suc,
            tipotran: context.tipotran,
          };
        });
      jest
        .spyOn(service as any, 'loadDevolucionContext')
        .mockImplementation(async () => {
          events.push('context-locked');
          return context;
        });
      jest
        .spyOn(service as any, 'ensureStagingTable')
        .mockImplementation(async () => {
          events.push('ensure-staging');
        });
      return { service, queryRunner, events };
    };

    it.each<[string, (service: any, user: any) => Promise<unknown>]>([
      [
        'devolverTodo',
        (service, actor) => service.devolverTodo('DF01-20261220-DVF-0001', actor),
      ],
      [
        'updateLinea',
        (service, actor) =>
          service.updateLinea('DF01-20261220-DVF-0001', 'L1', { ctdd: 1 }, actor),
      ],
      [
        'prepararDetalle',
        (service, actor) =>
          service.prepararDetalle('DF01-20261220-DVF-0001', actor),
      ],
    ])('%s bloquea antes del row lock o write', async (_name, invoke) => {
      const harness = buildHarness();
      jest
        .spyOn(harness.service as any, 'assertDevolucionEditable')
        .mockImplementation(() => {
          harness.events.push('editable');
          throw new ConflictException('STOP_AFTER_LOCK_CHECK');
        });
      jest
        .spyOn(harness.service as any, 'auditPrepareFailure')
        .mockResolvedValue(undefined);

      await expect(invoke(harness.service, user)).rejects.toMatchObject({
        status: 409,
      });

      expect(harness.events).toEqual([
        'pre-context',
        'mutex-set',
        'context-locked',
        'ensure-staging',
        'editable',
      ]);
      expect(harness.queryRunner.query).toHaveBeenCalledTimes(1);
    });
  });

  describe('prelecturas sin mutación', () => {
    it('lee identidad y origen sin row locks ni DML', async () => {
      const service = buildService() as any;
      const query = jest.fn().mockResolvedValue([
        {
          IDFOL_DEV: 'DF01-20261220-DVF-0001',
          IDFOLINICIAL_DEV: null,
          IDFOL_ORIG: 'DF01-20261220-VF-0001',
          AUT_DEV: 'DVF',
          ORIGEN_AUT_DEV: 'VF',
          SUC_DEV: 'DF01',
          AUT_ORIG: 'VF',
          ORIGEN_AUT_ORIG: 'VF',
        },
      ]);

      await expect(
        service.readDevolucionMutexContext(
          { query },
          'DF01-20261220-DVF-0001',
        ),
      ).resolves.toMatchObject({
        idfolDev: 'DF01-20261220-DVF-0001',
        idfolInicial: 'DF01-20261220-DVF-0001',
        idfolOrig: 'DF01-20261220-VF-0001',
        tipotran: 'VF',
      });
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0][0]).not.toMatch(/UPDATE|INSERT|DELETE|UPDLOCK|HOLDLOCK/i);
    });

  });
});
