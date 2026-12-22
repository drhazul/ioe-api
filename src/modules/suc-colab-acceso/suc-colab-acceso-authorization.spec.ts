import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { SucColabAccesoController } from './suc-colab-acceso.controller';

describe('SucColabAcceso authorization metadata', () => {
  it.each(['findAll', 'findOne', 'create', 'update', 'remove'])('protects %s', (method) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, SucColabAccesoController.prototype[method])).toContain(ExplicitFrontTotalGuard);
  });
});
