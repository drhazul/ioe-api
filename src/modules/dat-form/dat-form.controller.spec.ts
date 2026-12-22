import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DatFormController } from './dat-form.controller';
import { DatFormAdminGuard } from './dat-form-admin.guard';

describe('DatFormController', () => {
  it.each(['findAll', 'findAllAdmin', 'findOne', 'findOneAdmin', 'createAdmin', 'updateAdmin', 'updateEstadoAdmin', 'removeAdmin'] as const)(
    'protege acceso directo %s con ACCESO_TOTAL', (method) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, DatFormController.prototype[method])).toContain(DatFormAdminGuard);
    },
  );
  const user = { sub: 12, roleId: 7 } as any;
  let service: { findAll: jest.Mock };
  let access: { getEffectiveCrudPermissions: jest.Mock };
  let controller: DatFormController;

  beforeEach(() => {
    service = { findAll: jest.fn().mockResolvedValue([{ FORM: 'EFECTIVO' }]) };
    access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      }),
    };
    controller = new DatFormController(service as any, access as any);
  });

  it('mounts consumer catalog under explicit Front route', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        DatFormController.prototype.findAllForFront,
      ),
    ).toBe('consulta/:front');
  });

  it('requires effective Front read access and forwards catalog filters', async () => {
    const query = {
      includeInactive: 'true',
      form: 'VISA',
      nom: 'Tarjeta',
      estado: 'false',
    };

    await controller.findAllForFront(
      ' pv_cajas ',
      user,
      query.includeInactive,
      query.form,
      query.nom,
      query.estado,
    );

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'PV_CAJAS',
      'dat-form',
      true,
    );
    expect(service.findAll).toHaveBeenCalledWith(query);
  });

  it('rejects an unmapped Front before querying access or catalog data', async () => {
    await expect(
      controller.findAllForFront('DAT_JAA_CAT', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('rejects a PV_CAJAS caller without R before querying catalog data', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: false,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });

    await expect(
      controller.findAllForFront('PV_CAJAS', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.findAll).not.toHaveBeenCalled();
  });
});
