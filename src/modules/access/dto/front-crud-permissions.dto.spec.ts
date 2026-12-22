import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SetFrontCrudPermissionsDto, SetSingleFrontCrudDto } from './front-crud-permissions.dto';

describe('SetFrontCrudPermissionsDto', () => {
  it('rejects string booleans even when implicit conversion is enabled', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const body = {
      permisos: [
        {
          idModFront: 22012,
          idModulo: 2006,
          canRead: 'false',
          canCreate: false,
          canUpdate: false,
          canDelete: false,
          activo: true,
        },
      ],
      expectedPermisos: [],
    };

    await expect(
      pipe.transform(body, {
        type: 'body',
        metatype: SetFrontCrudPermissionsDto,
        data: '',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires explicit active flag', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const body = {
      permisos: [
        {
          idModFront: 22012,
          idModulo: 2006,
          canRead: false,
          canCreate: false,
          canUpdate: false,
          canDelete: false,
        },
      ],
      expectedPermisos: [],
    };

    await expect(
      pipe.transform(body, {
        type: 'body',
        metatype: SetFrontCrudPermissionsDto,
        data: '',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts an omitted reconciliation flag and rejects string booleans', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const body = {
      idModFront: 22012,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
      expectedPermisos: [],
    };
    await expect(pipe.transform(body, {
      type: 'body', metatype: SetSingleFrontCrudDto, data: '',
    })).resolves.toMatchObject({ preserveInactiveMaximum: undefined });

    await expect(pipe.transform({ ...body, preserveInactiveMaximum: 'false' }, {
      type: 'body', metatype: SetSingleFrontCrudDto, data: '',
    })).rejects.toBeInstanceOf(BadRequestException);
  });
});
