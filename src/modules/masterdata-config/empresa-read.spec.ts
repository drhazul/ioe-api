import { MasterdataConfigService } from './masterdata-config.service';
import { MasterdataConfigController } from './masterdata-config.controller';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

it('limita la consulta de respaldo a empresa y NIT de la primera sucursal', async () => {
  const query = jest.fn().mockResolvedValue([{EMPRESA:' IOE ',NIT:' 123 ',codigo:'DF01',dispositivosTotal:8}]);
  const controller = new MasterdataConfigController(new MasterdataConfigService({query} as any));
  expect(Reflect.getMetadata(GUARDS_METADATA, MasterdataConfigController)).toContain(JwtAuthGuard);
  await expect(controller.getEmpresa()).resolves.toEqual({nombreEmpresa:'IOE',nitEmpresa:'123'});
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(expect.stringMatching(/SELECT TOP 1[\s\S]+ORDER BY id ASC/));
});

it('exige ACCESO_TOTAL en las rutas directas de configuración maestra', () => {
  for (const method of ['getConfig', 'getEmpresa', 'saveConfig'] as const) {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, MasterdataConfigController.prototype[method]),
    ).toContain(ExplicitFrontTotalGuard);
  }
});
