import { PATH_METADATA } from '@nestjs/common/constants';
import { ColaboradoresController } from './colaboradores.controller';

describe('ColaboradoresController retired Clock endpoints', () => {
  it('does not expose biometric enrollment, template sync, PIN/QR, or punch routes', () => {
    const prototype = ColaboradoresController.prototype;
    const routePaths = Object.getOwnPropertyNames(prototype)
      .map((name) => Reflect.getMetadata(PATH_METADATA, prototype[name]))
      .flatMap((path) => (Array.isArray(path) ? path : [path]))
      .filter((path): path is string => typeof path === 'string');

    for (const path of [
      'terminal-profile',
      'validate-pin/:pin',
      ':id/credencial-qr',
      'qr-login',
      'marcar',
      ':id/reset-biometria',
      ':id/enrolar',
      ':id/biometria-mantenimiento',
      'adms/template-response',
    ]) {
      expect(routePaths).not.toContain(path);
    }
  });
});
