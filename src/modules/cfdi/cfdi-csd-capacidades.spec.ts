import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CfdiController } from './cfdi.controller';
import { resolveCertificateCapabilities } from './cfdi-access.guard';

describe('GET /cfdi/csd/capacidades', () => {
  it('devuelve capacidades de rutas reales y consulta autorización efectiva FACTURA_CSD', async () => {
    const getEffectiveCrudAuthorization = jest.fn().mockResolvedValue({
      accesoTotal: true,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
    const controller = Object.create(CfdiController.prototype) as CfdiController;
    Reflect.set(controller, 'access', { getEffectiveCrudAuthorization });
    const admin = { sub: 123, roleId: 0, username: 'ADMIN' } as never;

    await expect(controller.capacidadesCsd(admin)).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
    });
    expect(getEffectiveCrudAuthorization).toHaveBeenCalledWith(admin, 'FACTURA_CSD', 'cfdi');
  });

  it('mantiene lectura CSD y limita escritura a admin con flags CRUD requeridos', () => {
    expect(
      resolveCertificateCapabilities(
        { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
        false,
      ),
    ).toEqual({ canRead: true, canCreate: false, canUpdate: false, canDelete: false });
    expect(
      resolveCertificateCapabilities(
        { canRead: true, canCreate: true, canUpdate: false, canDelete: true },
        true,
      ),
    ).toEqual({ canRead: true, canCreate: false, canUpdate: false, canDelete: false });
  });

  it('devuelve capacidades falsas cuando falta ACCESO_TOTAL', async () => {
    const getEffectiveCrudAuthorization = jest.fn().mockResolvedValue({
      accesoTotal: false,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
    const controller = Object.create(CfdiController.prototype) as CfdiController;
    Reflect.set(controller, 'access', { getEffectiveCrudAuthorization });

    await expect(
      controller.capacidadesCsd({ sub: 8002, roleId: 8002 } as never),
    ).resolves.toEqual({ canRead: false, canCreate: false, canUpdate: false, canDelete: false });
    expect(getEffectiveCrudAuthorization).toHaveBeenCalledWith(
      expect.anything(),
      'FACTURA_CSD',
      'cfdi',
    );
    expect(Reflect.getMetadata(PATH_METADATA, CfdiController.prototype.capacidadesCsd)).toBe(
      'csd/capacidades',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, CfdiController)).toContain(JwtAuthGuard);
  });

  it('usa endpoint separado para el estado CSD mínimo de folios QUADRUM', async () => {
    const estadosPorFolios = jest.fn().mockResolvedValue([
      { idFol: 'FOL-1', tieneCsd: true, noCertificado: '12345' },
    ]);
    const controller = Object.create(CfdiController.prototype) as CfdiController;
    Reflect.set(controller, 'csd', { estadosPorFolios });

    await expect(
      controller.consultarEstadoCsdFolios({ idFols: ['FOL-1'] }),
    ).resolves.toEqual([
      { idFol: 'FOL-1', tieneCsd: true, noCertificado: '12345' },
    ]);
    expect(estadosPorFolios).toHaveBeenCalledWith(['FOL-1']);
    expect(
      Reflect.getMetadata(PATH_METADATA, CfdiController.prototype.consultarEstadoCsdFolios),
    ).toBe('csd/folios/estado');
  });
});
