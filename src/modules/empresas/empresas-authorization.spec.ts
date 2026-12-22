import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { EmpresasController } from './empresas.controller';

describe('Empresas authorization metadata', () => {
  it.each(['create', 'update', 'remove'])('protects %s', (method) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, EmpresasController.prototype[method])).toContain(ExplicitFrontTotalGuard);
  });
  it.each(['findAll', 'findOne'])('keeps shared query %s', (method) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, EmpresasController.prototype[method]) || []).not.toContain(ExplicitFrontTotalGuard);
  });
});
