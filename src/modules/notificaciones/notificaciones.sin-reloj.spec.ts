import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { NotificacionesController } from './notificaciones.controller';
import { NotificacionesModule } from './notificaciones.module';
import { NotificacionesService } from './notificaciones.service';

describe('notificaciones sin reloj', () => {
  it('no registra controller ni rutas HTTP legacy', () => {
    const controllers = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      NotificacionesModule,
    ) ?? [];
    expect(controllers).not.toContain(NotificacionesController);
  });

  it('conserva cron de contratos y no registra cron de faltas', () => {
    const stop = jest.fn();
    const registry = {
      getCronJob: jest.fn(() => ({ start: jest.fn(), stop })),
    } as unknown as SchedulerRegistry;
    const service = new NotificacionesService({} as DataSource, registry);
    service.onModuleInit();
    expect(registry.getCronJob).toHaveBeenCalledTimes(1);
    expect(registry.getCronJob).toHaveBeenCalledWith('notificaciones-contratos-08-00');
    expect('runCron' in NotificacionesController.prototype).toBe(false);
  });
});
