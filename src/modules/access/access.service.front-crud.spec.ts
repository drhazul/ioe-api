import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccessService } from './access.service';

function createService(options?: {
  userGroups?: Array<{ IDGRUPMOD_FRONT: number; ACTIVO: boolean }>;
  roleGroups?: Array<{ IDGRUPMOD_FRONT: number; ACTIVO: boolean }>;
  query?: jest.Mock;
}) {
  const manager = {
    query: options?.query ?? jest.fn().mockResolvedValue([]),
    transaction: jest.fn(async (work) => work(manager)),
  };
  const roleFind = jest.fn().mockResolvedValue(options?.roleGroups ?? []);
  const userFind = jest.fn().mockResolvedValue(options?.userGroups ?? []);
  const service = new AccessService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { manager } as any,
    { find: roleFind } as any,
    { find: userFind } as any,
    {} as any,
    {} as any,
  );
  return { service, manager, roleFind, userFind };
}

describe('permisos CRUD de grupos Front', () => {
  it('contrato anterior propaga unión máxima y exige snapshot completo', async () => {
    const { service } = createService();
    const flags = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const a = { idModFront: 1, idModulo: 10, ...flags };
    const b = { idModFront: 1, idModulo: 11, ...flags };
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [10, 11].map((idModulo) => ({
            codigo: String(idModulo),
            idModulo,
            activo: true,
            ambiguo: false,
          })),
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await expect(
      service.setLegacyFrontCrudPermissions(7, {
        expectedPermisos: [a, b],
        permisos: [a],
      }),
    ).rejects.toThrow('snapshot completo');
    await service.setLegacyFrontCrudPermissions(7, {
      expectedPermisos: [a, b],
      permisos: [a, { ...b, canUpdate: true }],
    });
    expect(save).toHaveBeenLastCalledWith(
      7,
      {
        expectedPermisos: [a, b],
        permisos: [
          { ...a, canUpdate: true },
          { ...b, canUpdate: true },
        ],
      },
      [
        {
          idModFront: 1,
          codigoFront: 'F',
          backends: [
            { codigo: '10', idModulo: 10 },
            { codigo: '11', idModulo: 11 },
          ],
        },
      ],
    );
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('conserva sin cambios desigualdades históricas al editar otro Front', async () => {
    const { service } = createService();
    const base = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const a = { idModFront: 1, idModulo: 10, ...base };
    const b = { idModFront: 1, idModulo: 11, ...base, canCreate: true };
    const other = { idModFront: 2, idModulo: 20, ...base };
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 2,
          codigo: 'G',
          nombre: 'Otro Front',
          depto: null,
          activo: true,
          candidatos: [
            { codigo: 'c', idModulo: 20, activo: true, ambiguo: false },
          ],
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await service.setLegacyFrontCrudPermissions(7, {
      expectedPermisos: [a, b, other],
      permisos: [a, b, { ...other, canUpdate: true }],
    });
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ expectedPermisos: [a, b, other] }),
      [
        {
          idModFront: 2,
          codigoFront: 'G',
          backends: [{ codigo: 'c', idModulo: 20 }],
        },
      ],
    );
  });
  it('ruta anterior no reduce la unión de Backend divergentes', async () => {
    const { service } = createService();
    const a = {
      idModFront: 1,
      idModulo: 10,
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const b = { ...a, idModulo: 11, canCreate: false, canUpdate: true };
    jest.spyOn(service, 'getGrupoFrontBackendCandidates').mockResolvedValue([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
        ],
      },
    ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await expect(
      service.setLegacyFrontCrudPermissions(7, {
        expectedPermisos: [a, b],
        permisos: [
          { ...a, canCreate: false },
          { ...b, canUpdate: false },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(save).not.toHaveBeenCalled();
    await service.setLegacyFrontCrudPermissions(7, {
      expectedPermisos: [a, b],
      permisos: [
        { ...a, canUpdate: true },
        { ...b, canCreate: true },
      ],
    });
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        permisos: [
          { ...a, canUpdate: true },
          { ...b, canCreate: true, canUpdate: true },
        ],
      }),
      expect.any(Array),
    );
  });
  it('conserva sin cambios permisos históricos de otro Backend inactivo al editar un Front distinto', async () => {
    const historic = {
      idModFront: 1,
      idModulo: 10,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const target = {
      idModFront: 2,
      idModulo: 20,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 7 }])
      .mockResolvedValueOnce([historic, target])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 1 }, { IDMOD_FRONT: 2 }])
      .mockResolvedValueOnce([{ IDMODULO: 20 }])
      .mockResolvedValue([]);
    const { service } = createService({ query });
    await service.setGrupoFrontCrudPermissions(7, {
      expectedPermisos: [historic, target],
      permisos: [historic, { ...target, canUpdate: true }],
    });
    const writes = query.mock.calls.filter(([statement]) =>
      /^(UPDATE|INSERT|DELETE)/.test(statement.trim()),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0][1].slice(0, 3)).toEqual([7, 2, 20]);
  });

  it('rechaza modificar permisos de un Backend inactivo', async () => {
    const historic = {
      idModFront: 1,
      idModulo: 10,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 7 }])
      .mockResolvedValueOnce([historic])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 1 }])
      .mockResolvedValueOnce([]);
    const { service } = createService({ query });
    await expect(
      service.setGrupoFrontCrudPermissions(7, {
        expectedPermisos: [historic],
        permisos: [{ ...historic, canUpdate: true }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      query.mock.calls.some(([statement]) =>
        /^(UPDATE|INSERT|DELETE)/.test(statement.trim()),
      ),
    ).toBe(false);
  });
  it('rechaza guardar por API si un permiso inactivo contiene flags no presentes en los activos', async () => {
    const { service } = createService();
    jest.spyOn(service, 'getGrupoFrontBackendCandidates').mockResolvedValue([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
        ],
      },
    ]);
    const flags = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    };
    const save = jest.spyOn(service, 'setGrupoFrontCrudPermissions');
    await expect(
      service.setSingleFrontCrudPermissions(7, {
        idModFront: 1,
        ...flags,
        activo: true,
        expectedPermisos: [
          { idModFront: 1, idModulo: 10, ...flags, activo: true },
          {
            idModFront: 1,
            idModulo: 11,
            ...flags,
            canCreate: true,
            activo: false,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(save).not.toHaveBeenCalled();
  });
  it('rechaza pares nuevos en el contrato anterior y conserva el snapshot en edición existente', async () => {
    const { service } = createService();
    const flags = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const existing = { idModFront: 1, idModulo: 10, ...flags };
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [
            { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          ],
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await expect(
      service.setLegacyFrontCrudPermissions(7, {
        permisos: [existing],
        expectedPermisos: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    await service.setLegacyFrontCrudPermissions(7, {
      permisos: [{ ...existing, canUpdate: true }],
      expectedPermisos: [existing],
    });
    expect(save).toHaveBeenCalledWith(
      7,
      {
        permisos: [{ ...existing, canUpdate: true }],
        expectedPermisos: [existing],
      },
      [
        {
          idModFront: 1,
          codigoFront: 'F',
          backends: [{ codigo: 'a', idModulo: 10 }],
        },
      ],
    );
  });
  it('rechaza editar relación heredada fuera del mapa canónico Front/Backend', async () => {
    const { service } = createService();
    const flags = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const existing = { idModFront: 1, idModulo: 10, ...flags };
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [10, 11].map((idModulo) => ({
            codigo: String(idModulo),
            idModulo,
            activo: true,
            ambiguo: false,
          })),
        },
      ]);
    const save = jest.spyOn(service, 'setGrupoFrontCrudPermissions');
    await expect(
      service.setLegacyFrontCrudPermissions(7, {
        expectedPermisos: [existing],
        permisos: [{ ...existing, canUpdate: true }],
      }),
    ).rejects.toThrow('no coinciden con el mapa canónico');
    expect(save).not.toHaveBeenCalled();
  });
  it('rechaza cambios del catálogo Front dentro de la transacción', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 7 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 1, CODIGO: 'OTRO', ACTIVO: true }])
      .mockResolvedValueOnce([]);
    const { service } = createService({ query });
    await expect(
      service.setGrupoFrontCrudPermissions(
        7,
        { permisos: [], expectedPermisos: [] },
        {
          idModFront: 1,
          codigoFront: 'SUCURSALES',
          backends: [
            { codigo: 'dat-suc', idModulo: 10 },
            { codigo: 'sucursales', idModulo: 11 },
          ],
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('rechaza Backend desactivado dentro de la transacción', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 7 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { IDMOD_FRONT: 1, CODIGO: 'SUCURSALES', ACTIVO: true },
      ])
      .mockResolvedValueOnce([
        { IDMODULO: 10, CODIGO: 'dat-suc', ACTIVO: true },
        { IDMODULO: 11, CODIGO: 'sucursales', ACTIVO: false },
      ]);
    const { service } = createService({ query });
    await expect(
      service.setGrupoFrontCrudPermissions(
        7,
        { permisos: [], expectedPermisos: [] },
        {
          idModFront: 1,
          codigoFront: 'SUCURSALES',
          backends: [
            { codigo: 'dat-suc', idModulo: 10 },
            { codigo: 'sucursales', idModulo: 11 },
          ],
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(query).toHaveBeenCalledTimes(4);
  });
  it('expande flags del Front a Backend resueltos y conserva el snapshot para concurrencia', async () => {
    const { service } = createService();
    const flags = {
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    jest.spyOn(service, 'getGrupoFrontBackendCandidates').mockResolvedValue([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
        ],
      },
    ]);
    const old = [
      { idModFront: 1, idModulo: 10, ...flags },
      { idModFront: 2, idModulo: 20, ...flags },
    ];
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await service.setSingleFrontCrudPermissions(7, {
      idModFront: 1,
      ...flags,
      expectedPermisos: old,
    });
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        expectedPermisos: expect.arrayContaining(old),
        permisos: expect.arrayContaining([
          { idModFront: 1, idModulo: 10, ...flags },
          { idModFront: 1, idModulo: 11, ...flags },
          { idModFront: 2, idModulo: 20, ...flags },
        ]),
      }),
      [
        {
          idModFront: 1,
          codigoFront: 'F',
          backends: [
            { codigo: 'a', idModulo: 10 },
            { codigo: 'b', idModulo: 11 },
          ],
        },
      ],
    );
  });

  it('al agregar Backend conserva en toda relación el permiso máximo que ya tenía el Front', async () => {
    const { service } = createService();
    const requested = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const previous = {
      idModFront: 1,
      idModulo: 10,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      activo: true,
    };
    jest.spyOn(service, 'getGrupoFrontBackendCandidates').mockResolvedValue([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
        ],
      },
    ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await service.setSingleFrontCrudPermissions(7, {
      idModFront: 1,
      ...requested,
      expectedPermisos: [previous],
    });
    const inherited = {
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      activo: true,
    };
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        expectedPermisos: [previous],
        permisos: [
          { idModFront: 1, idModulo: 10, ...inherited },
          { idModFront: 1, idModulo: 11, ...inherited },
        ],
      }),
      [
        {
          idModFront: 1,
          codigoFront: 'F',
          backends: [
            { codigo: 'a', idModulo: 10 },
            { codigo: 'b', idModulo: 11 },
          ],
        },
      ],
    );
  });

  it('al ampliar mapa divergente calcula unión máxima antes de bloquear reducciones', async () => {
    const { service } = createService();
    const requested = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const create = {
      idModFront: 1,
      idModulo: 10,
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const update = {
      ...create,
      idModulo: 11,
      canCreate: false,
      canUpdate: true,
    };
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [10, 11, 12].map((idModulo) => ({
            codigo: String(idModulo),
            idModulo,
            activo: true,
            ambiguo: false,
          })),
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    await service.setSingleFrontCrudPermissions(7, {
      idModFront: 1,
      ...requested,
      expectedPermisos: [create, update],
    });
    const inherited = {
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      activo: true,
    };
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        permisos: [10, 11, 12].map((idModulo) => ({
          idModFront: 1,
          idModulo,
          ...inherited,
        })),
      }),
      expect.any(Array),
    );
  });

  it('solo conserva banderas exclusivas de filas inactivas tras consentimiento explícito', async () => {
    const { service } = createService();
    const candidates = jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [
            { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
            { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
          ],
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
    const current = [
      {
        idModFront: 1,
        idModulo: 10,
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        activo: true,
      },
      {
        idModFront: 1,
        idModulo: 11,
        canRead: true,
        canCreate: true,
        canUpdate: false,
        canDelete: false,
        activo: false,
      },
    ];
    const requested = {
      idModFront: 1,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
      expectedPermisos: current,
    };
    await expect(
      service.setSingleFrontCrudPermissions(7, requested),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(save).not.toHaveBeenCalled();

    await service.setSingleFrontCrudPermissions(7, {
      ...requested,
      preserveInactiveMaximum: true,
    });
    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        permisos: [10, 11].map((idModulo) => ({
          idModFront: 1,
          idModulo,
          canRead: true,
          canCreate: true,
          canUpdate: false,
          canDelete: false,
          activo: true,
        })),
      }),
      [
        {
          idModFront: 1,
          codigoFront: 'F',
          backends: [
            { codigo: 'a', idModulo: 10 },
            { codigo: 'b', idModulo: 11 },
          ],
        },
      ],
    );
    expect(candidates).toHaveBeenCalledTimes(2);
  });

  it('permite desactivar el Front divergente conservando el máximo de todos sus Backend', async () => {
    const { service } = createService();
    const current = [
      {
        idModFront: 1,
        idModulo: 10,
        canRead: true,
        canCreate: true,
        canUpdate: false,
        canDelete: false,
        activo: true,
      },
      {
        idModFront: 1,
        idModulo: 11,
        canRead: true,
        canCreate: false,
        canUpdate: true,
        canDelete: false,
        activo: true,
      },
    ];
    jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [10, 11].map((idModulo) => ({
            codigo: String(idModulo),
            idModulo,
            activo: true,
            ambiguo: false,
          })),
        },
      ]);
    const save = jest
      .spyOn(service, 'setGrupoFrontCrudPermissions')
      .mockResolvedValue({ idGrupmodFront: 7, permisos: [] });

    await service.setSingleFrontCrudPermissions(7, {
      idModFront: 1,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      activo: false,
      expectedPermisos: current,
    });

    expect(save).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        permisos: [10, 11].map((idModulo) => ({
          idModFront: 1,
          idModulo,
          canRead: true,
          canCreate: true,
          canUpdate: true,
          canDelete: false,
          activo: false,
        })),
      }),
      expect.any(Array),
    );
  });

  it('rechaza Backend sin conciliar o inexistente antes de escribir', async () => {
    const { service } = createService();
    const flags = {
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const candidates = jest
      .spyOn(service, 'getGrupoFrontBackendCandidates')
      .mockResolvedValue([
        {
          idModFront: 1,
          codigo: 'F',
          nombre: 'Front',
          depto: null,
          activo: true,
          candidatos: [
            { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          ],
        },
      ]);
    const save = jest.spyOn(service, 'setGrupoFrontCrudPermissions');
    await expect(
      service.setSingleFrontCrudPermissions(7, {
        idModFront: 1,
        ...flags,
        expectedPermisos: [{ idModFront: 1, idModulo: 99, ...flags }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    candidates.mockResolvedValueOnce([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: null, activo: false, ambiguo: false },
        ],
      },
    ]);
    await expect(
      service.setSingleFrontCrudPermissions(7, {
        idModFront: 1,
        ...flags,
        expectedPermisos: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });
  it('resume permisos activos por Front y conserva el detalle de Backend inactivos', async () => {
    const { service } = createService();
    jest.spyOn(service, 'getGrupoFrontCrudPermissions').mockResolvedValue([
      {
        idModFront: 1,
        idModulo: 10,
        codigoFront: 'F',
        nombreFront: 'Front',
        codigoBackend: 'a',
        canRead: true,
        canCreate: true,
        canUpdate: false,
        canDelete: false,
        activo: true,
      },
      {
        idModFront: 1,
        idModulo: 11,
        codigoFront: 'F',
        nombreFront: 'Front',
        codigoBackend: 'b',
        canRead: true,
        canCreate: false,
        canUpdate: true,
        canDelete: false,
        activo: true,
      },
      {
        idModFront: 1,
        idModulo: 12,
        codigoFront: 'F',
        nombreFront: 'Front',
        codigoBackend: 'c',
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
        activo: false,
      },
    ]);
    const rows = await service.getGrupoFrontCrudSummary(8);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      idModFront: 1,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
    });
    expect(rows[0].backends).toHaveLength(3);
    expect(rows[0].backends[2]).toMatchObject({ idModulo: 12, activo: false });
    expect(rows[0]).toMatchObject({
      activo: true,
      pendienteConciliacion: true,
    });
  });

  it('muestra la configuración latente de un Front sin activarla', async () => {
    const { service } = createService();
    jest
      .spyOn(service, 'getGrupoFrontCrudPermissions')
      .mockResolvedValue([
        {
          idModFront: 1,
          idModulo: 10,
          codigoFront: 'F',
          nombreFront: 'Front',
          codigoBackend: 'a',
          canRead: false,
          canCreate: true,
          canUpdate: false,
          canDelete: false,
          activo: false,
        },
      ]);
    const rows = await service.getGrupoFrontCrudSummary(8);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      idModFront: 1,
      canCreate: true,
      activo: false,
      pendienteConciliacion: false,
    });
  });
  it('no amplía sucursales por roleId=1; requiere asignación UMS o total Front explícito', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([{ SUC: 'DF01' }, { SUC: 'DF01' }]);
    const { service, manager } = createService({ query });
    await expect(
      service.getUserBranchScope(
        { sub: 20, roleId: 1, username: 'inventario' },
        'dat_jaa_alm',
      ),
    ).resolves.toEqual({ accesoTotal: false, sucursales: ['DF01'] });
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('dbo.USR_MOD_SUC'),
      ['DAT_JAA_ALM', 'inventario'],
    );
  });

  it('total Front explícito habilita alcance total y evita consultar UMS', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const { service, manager } = createService({
      query,
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(
      service.getUserBranchScope(
        { sub: 20, roleId: 2, username: 'inventario' },
        'DAT_JAA_ALM',
      ),
    ).resolves.toEqual({ accesoTotal: true, sucursales: [] });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('deniega rol nulo sin interpretarlo como rol 0', async () => {
    const { service, manager } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: null },
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('deniega rol vacío sin interpretarlo como rol 0', async () => {
    const { service } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: '  ' },
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
  });
  it('deniega rol booleano sin interpretarlo como rol 0', async () => {
    const { service } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: false },
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
  });
  it.each([
    { sub: true, roleId: 7 },
    { sub: [], roleId: 7 },
    { sub: ' ', roleId: 7 },
    { sub: 20, roleId: {} },
    { sub: 20, roleId: -1 },
    { idUsuario: false, sub: 20, roleId: 7 },
  ])(
    'deniega identidad CRUD malformada %p antes de resolver grupos',
    async (identity) => {
      const { service, manager } = createService({
        roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
      });
      await expect(
        service.getEffectiveCrudPermissions(
          identity,
          'DAT_CONT_CAPTURA',
          'capturas',
          true,
        ),
      ).resolves.toEqual({
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      });
      expect(manager.query).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, false, true])(
    'rol 0 respeta grupo individual sin total, modo %p',
    async (mode) => {
      const { service } = createService({
        userGroups: [{ IDGRUPMOD_FRONT: 12, ACTIVO: true }],
        roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
      });
      await expect(
        service.getEffectiveCrudPermissions(
          { idUsuario: 20, roleId: 0 },
          'FACTURA_VIEW',
          'facturacion',
          mode,
        ),
      ).resolves.toEqual({
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      });
    },
  );
  it('requiere grupo total explícito y respeta precedencia individual', async () => {
    const { service } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 12, ACTIVO: true }],
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(service.hasExplicitFrontTotal(20, 0)).resolves.toBe(false);
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 0 },
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
  });

  it('concede total explícito por rol cuando no hay grupos individuales', async () => {
    const { service } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(service.hasExplicitFrontTotal(20, 7)).resolves.toBe(true);
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
  });
  it('deniega por defecto cuando no hay grupo Front efectivo', async () => {
    const { service, manager } = createService();
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'MOD_VENTAS',
        'MOD_VENTAS',
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('usa asignaciones individuales activas en lugar de grupos por rol', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { canRead: 1, canCreate: 1, canUpdate: 0, canDelete: 0 },
      ]);
    const { service } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 12, ACTIVO: true }],
      roleGroups: [{ IDGRUPMOD_FRONT: 19, ACTIVO: true }],
      query,
    });

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'MOD_VENTAS',
        'MOD_VENTAS',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: false,
    });
    expect(query.mock.calls[0][0]).toContain('p.IDGRUPMOD_FRONT IN (@1)');
    expect(query.mock.calls[0][0]).toContain(
      'mf.CODIGO))) = UPPER(LTRIM(RTRIM(@0)))',
    );
    expect(query.mock.calls[0][0]).toContain('m.CODIGO))) IN (@2)');
    expect(query.mock.calls[0][1]).toEqual(['MOD_VENTAS', 12, 'MOD_VENTAS']);
  });

  it('combina banderas de grupos activos para el mismo par de módulos', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { canRead: 1, canCreate: 1, canUpdate: 1, canDelete: 0 },
      ]);
    const { service } = createService({
      roleGroups: [
        { IDGRUPMOD_FRONT: 12, ACTIVO: true },
        { IDGRUPMOD_FRONT: 13, ACTIVO: true },
      ],
      query,
    });

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'MOD_VENTAS',
        'MOD_VENTAS',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
    });
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('INNER JOIN dbo.GRUPMOD_FRONT_MOD gm');
    expect(sql).toContain('gm.IDMOD_FRONT = p.IDMOD_FRONT');
    expect(sql).toContain(
      'INNER JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT = p.IDMOD_FRONT',
    );
    expect(sql).toContain('INNER JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO');
    expect(sql).toContain('mf.CODIGO))) = UPPER(LTRIM(RTRIM(@0)))');
    expect(sql).toContain('m.CODIGO))) IN (@3)');
    expect(sql.match(/FROM dbo\.GRUPMOD_FRONT_PERM p/g)).toHaveLength(1);
    expect(sql).toContain('p.IDGRUPMOD_FRONT IN (@1, @2)');
    expect(query.mock.calls[0][0]).toContain('MAX(CONVERT(int, p.CAN_CREATE))');
    expect(query.mock.calls[0][0]).toContain('MAX(CONVERT(int, p.CAN_UPDATE))');
    expect(query.mock.calls[0][1]).toEqual([
      'MOD_VENTAS',
      12,
      13,
      'MOD_VENTAS',
    ]);
  });

  it('aplica unión máxima del Front a cada Backend del mapa y rechaza pares ajenos', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { canRead: 1, canCreate: 1, canUpdate: 1, canDelete: 1 },
      ]);
    const { service } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 12, ACTIVO: true }],
      query,
    });

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_MB51',
        'datmb51',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(query.mock.calls[0][0]).toContain('m.CODIGO))) IN (@2, @3, @4, @5)');
    expect(query.mock.calls[0][1]).toEqual([
      'DAT_JAA_MB51',
      12,
      'datmb51',
      'datart',
      'dat-cmov',
      'jrq',
    ]);

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_MB51',
        'datart',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(query.mock.calls[1][1]).toEqual([
      'DAT_JAA_MB51',
      12,
      'datmb51',
      'datart',
      'dat-cmov',
      'jrq',
    ]);

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_MB51',
        'dat-cmov',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(query.mock.calls[2][1]).toEqual([
      'DAT_JAA_MB51',
      12,
      'datmb51',
      'datart',
      'dat-cmov',
      'jrq',
    ]);

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_MB51',
        'pagos-servicios',
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('deniega Front sin mapa antes de consultar grants legacy exactos', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { canRead: 1, canCreate: 1, canUpdate: 1, canDelete: 1 },
      ]);
    const { service, manager } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 12, ACTIVO: true }],
      query,
    });

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'FRONT_SIN_MAPA',
        'datart',
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('conserva acceso total explícito para Front sin mapa', async () => {
    const { service, manager } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'FRONT_SIN_MAPA',
        'datart',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('resuelve asignaciones y CRUD con el manager transaccional y conserva precedencia de usuario', async () => {
    const globalQuery = jest.fn();
    const { service, roleFind, userFind } = createService({
      query: globalQuery,
    });
    const txQuery = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 12 }])
      .mockResolvedValueOnce([
        { canRead: 1, canCreate: 0, canUpdate: 1, canDelete: 0 },
      ]);

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_CAT',
        'jrq',
        true,
        { query: txQuery } as any,
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: false,
      canUpdate: true,
      canDelete: false,
    });

    expect(txQuery).toHaveBeenCalledTimes(2);
    expect(txQuery.mock.calls[0][0]).toContain(
      'dbo.USR_GRUPMOD_FRONT WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain(
      'dbo.GRUPMOD_FRONT_PERM p WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain(
      'dbo.GRUPMOD_FRONT g WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain(
      'dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain(
      'dbo.MOD_FRONT mf WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain('dbo.MODULO m WITH (HOLDLOCK)');
    expect(globalQuery).not.toHaveBeenCalled();
    expect(roleFind).not.toHaveBeenCalled();
    expect(userFind).not.toHaveBeenCalled();
  });

  it('usa el grupo de rol solo sin asignaciones directas y respeta total explicito', async () => {
    const { service } = createService();
    const txQuery = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 0 }]);

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'DAT_JAA_CAT',
        'jrq',
        true,
        { query: txQuery } as any,
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(txQuery).toHaveBeenCalledTimes(2);
    expect(txQuery.mock.calls[0][0]).toContain(
      'dbo.USR_GRUPMOD_FRONT WITH (HOLDLOCK)',
    );
    expect(txQuery.mock.calls[1][0]).toContain(
      'dbo.ROL_GRUPMOD_FRONT WITH (HOLDLOCK)',
    );

    const noGroups = jest.fn().mockResolvedValue([]);
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 0 },
        'DAT_JAA_CAT',
        'jrq',
        true,
        { query: noGroups } as any,
      ),
    ).resolves.toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    expect(noGroups).toHaveBeenCalledTimes(2);
  });

  it('normaliza flags sin convertir cadenas y deniega activo omitido', () => {
    const { service } = createService();
    const normalized = (service as any).normalizeFrontCrudPermissions([
      {
        idModFront: 8,
        idModulo: 9,
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      },
    ]);
    expect(normalized[0].activo).toBe(false);
    expect(() =>
      (service as any).normalizeFrontCrudPermissions([
        {
          idModFront: 8,
          idModulo: 9,
          canRead: 'false',
          canCreate: false,
          canUpdate: false,
          canDelete: false,
          activo: true,
        },
      ]),
    ).toThrow(BadRequestException);
  });

  it('concede CRUD total solo para grupo centinela o rol administrador', async () => {
    const { service, manager } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 7 },
        'MOD_VENTAS',
        'MOD_VENTAS',
      ),
    ).resolves.toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    expect(manager.query).not.toHaveBeenCalled();

    await expect(
      service.getEffectiveCrudPermissions(
        { idUsuario: 20, roleId: 0 },
        'MOD_VENTAS',
        'MOD_VENTAS',
      ),
    ).resolves.toMatchObject({ canCreate: true, canDelete: true });
  });

  it('rechaza una instantánea vencida antes de reemplazar permisos', async () => {
    const current = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([current]);
    const { service, manager } = createService({ query });

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [],
        expectedPermisos: [],
      } as any),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(manager.query).toHaveBeenCalledTimes(2);
  });

  it('guarda permisos solo para pares Front/backend vigentes', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 8 }])
      .mockResolvedValueOnce([{ IDMODULO: 9 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const { service, manager } = createService({ query });
    const permission = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      activo: true,
    };

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [permission],
        expectedPermisos: [],
      } as any),
    ).resolves.toMatchObject({ idGrupmodFront: 5, permisos: [permission] });
    expect(manager.query.mock.calls[4][0]).toContain(
      'INSERT INTO dbo.GRUPMOD_FRONT_PERM',
    );
    expect(manager.query.mock.calls[4][1]).toEqual([
      5,
      8,
      9,
      true,
      true,
      true,
      false,
      true,
    ]);
  });

  it('rechaza Front sin membresía antes de escribir grants', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const { service, manager } = createService({ query });
    const permission = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [permission],
        expectedPermisos: [],
      } as any),
    ).rejects.toThrow('Módulos front no asignados al grupo: 8');

    expect(manager.query).toHaveBeenCalledTimes(3);
    expect(manager.query.mock.calls[2][0]).toContain(
      'dbo.GRUPMOD_FRONT_MOD',
    );
    expect(query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql))).toBe(
      true,
    );
  });

  it('rechaza Backend inactivo o inexistente antes de escribir grants', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 8 }])
      .mockResolvedValueOnce([]);
    const { service, manager } = createService({ query });
    const permission = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [permission],
        expectedPermisos: [],
      } as any),
    ).rejects.toThrow('Módulos backend inexistentes o inactivos: 9');

    expect(manager.query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql))).toBe(
      true,
    );
  });

  it('conserva filas iguales y aplica solo cambios por clave', async () => {
    const row = (idModulo: number, canCreate = false) => ({
      idModFront: 8,
      idModulo,
      canRead: true,
      canCreate,
      canUpdate: false,
      canDelete: false,
      activo: true,
    });
    const current = [row(1), row(2), row(3)];
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce([{ IDMOD_FRONT: 8 }])
      .mockResolvedValueOnce([1, 2, 3, 4].map((IDMODULO) => ({ IDMODULO })))
      .mockResolvedValue([]);
    const { service } = createService({ query });
    await service.setGrupoFrontCrudPermissions(5, {
      expectedPermisos: current,
      permisos: [row(1), row(2, true), row(4)],
    } as any);
    const writes = query.mock.calls.slice(4);
    expect(writes).toHaveLength(3);
    expect(writes[0][0]).toContain('DELETE FROM dbo.GRUPMOD_FRONT_PERM');
    expect(writes[0][1]).toEqual([5, 8, 3]);
    expect(writes[1][0]).toContain('UPDATE dbo.GRUPMOD_FRONT_PERM');
    expect(writes[1][1]).toEqual([5, 8, 2, true, true, false, false, true]);
    expect(writes[2][0]).toContain('INSERT INTO dbo.GRUPMOD_FRONT_PERM');
    expect(writes[2][1]).toEqual([5, 8, 4, true, false, false, false, true]);
  });

  it('rechaza ACCESO_TOTAL antes de abrir una transacción de CRUD por módulo', async () => {
    const { service, manager } = createService();

    await expect(
      service.setGrupoFrontCrudPermissions(0, {
        permisos: [],
        expectedPermisos: [],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(manager.transaction).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('rechaza grupo inexistente sin mutar grants', async () => {
    const query = jest.fn().mockResolvedValueOnce([]);
    const { service, manager } = createService({ query });

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [],
        expectedPermisos: [],
      } as any),
    ).rejects.toThrow('GRUPMOD_FRONT 5 no existe');

    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql))).toBe(true);
  });

  it('rechaza claves CRUD duplicadas antes de abrir una transacción', async () => {
    const { service, manager } = createService();
    const permission = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };

    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        permisos: [permission, permission],
        expectedPermisos: [],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(manager.transaction).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });

  it.each([
    [
      'relación fuera del mapa',
      [{ codigo: 'users', idModulo: 9 }],
      [{ IDMODULO: 9, CODIGO: 'users', ACTIVO: true }],
    ],
    [
      'ID Backend distinto',
      [{ codigo: 'deptos', idModulo: 99 }],
      [{ IDMODULO: 9, CODIGO: 'deptos', ACTIVO: true }],
    ],
    [
      'código Backend ambiguo',
      [{ codigo: 'deptos', idModulo: 9 }],
      [
        { IDMODULO: 9, CODIGO: 'deptos', ACTIVO: true },
        { IDMODULO: 10, CODIGO: 'deptos', ACTIVO: true },
      ],
    ],
  ])('rechaza %s antes de escribir grants', async (_case, mapping, backendRows) => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { IDMOD_FRONT: 8, CODIGO: 'DEPARTAMENTOS', ACTIVO: true },
      ])
      .mockResolvedValueOnce(backendRows);
    const { service } = createService({ query });

    await expect(
      service.setGrupoFrontCrudPermissions(
        5,
        { permisos: [], expectedPermisos: [] },
        {
          idModFront: 8,
          codigoFront: 'DEPARTAMENTOS',
          backends: mapping as Array<{ codigo: string; idModulo: number }>,
        },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql))).toBe(true);
  });

  it('rechaza reducir un Front activo con permisos Backend divergentes', async () => {
    const { service } = createService();
    const current = [
      {
        idModFront: 1,
        idModulo: 10,
        canRead: true,
        canCreate: true,
        canUpdate: false,
        canDelete: false,
        activo: true,
      },
      {
        idModFront: 1,
        idModulo: 11,
        canRead: true,
        canCreate: false,
        canUpdate: true,
        canDelete: false,
        activo: true,
      },
    ];
    jest.spyOn(service, 'getGrupoFrontBackendCandidates').mockResolvedValue([
      {
        idModFront: 1,
        codigo: 'F',
        nombre: 'Front',
        depto: null,
        activo: true,
        candidatos: [
          { codigo: 'a', idModulo: 10, activo: true, ambiguo: false },
          { codigo: 'b', idModulo: 11, activo: true, ambiguo: false },
        ],
      },
    ]);
    const save = jest.spyOn(service, 'setGrupoFrontCrudPermissions');

    await expect(
      service.setSingleFrontCrudPermissions(5, {
        idModFront: 1,
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        activo: true,
        expectedPermisos: current,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(save).not.toHaveBeenCalled();
  });

  it('propaga fallo de escritura dentro de la transacción', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ IDGRUPMOD_FRONT: 5 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDMOD_FRONT: 8 }])
      .mockResolvedValueOnce([{ IDMODULO: 9 }])
      .mockRejectedValueOnce(new Error('fallo SQL'));
    const { service, manager } = createService({ query });
    const permission = {
      idModFront: 8,
      idModulo: 9,
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      activo: true,
    };
    await expect(
      service.setGrupoFrontCrudPermissions(5, {
        expectedPermisos: [],
        permisos: [permission],
      } as any),
    ).rejects.toThrow('fallo SQL');
    expect(manager.transaction).toHaveBeenCalledTimes(1);
  });
});

describe('Menú de Mermas por grupo efectivo', () => {
  it.each([0, 17])(
    'conserva módulos asignados al grupo %i sin filtrar por nombre de rol',
    async (group) => {
      const { service } = createService({
        userGroups: [{ IDGRUPMOD_FRONT: group, ACTIVO: true }],
      });
      const mod = { IDMOD_FRONT: 9, CODIGO: 'DAT_JAA_MERM', NOMBRE: 'Gestion' };
      const query = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([{ MODULO: mod }]),
      };
      Object.assign(service, {
        rolRepo: { findOne: async () => ({ NOMBRE: 'OPERADOR' }) },
        modFrontRepo: { find: async () => [mod] },
        gfmRepo: { createQueryBuilder: () => query },
      });
      expect(await service.getFrontMenu(20, 7)).toEqual([
        { codigo: mod.CODIGO, nombre: mod.NOMBRE, depto: null },
      ]);
      expect(query.getMany).toHaveBeenCalledTimes(group === 0 ? 0 : 1);
    },
  );
});

describe('autorización CRUD efectiva', () => {
  it('reconoce ACCESO_TOTAL por asignación directa activa', async () => {
    const { service } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(service.getEffectiveCrudAuthorization(
      { sub: 7, roleId: 2 }, 'ADMIN_DAT_FORM', 'dat-form',
    )).resolves.toEqual({
      accesoTotal: true,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
  });

  it('usa la asignación de rol si usuario no tiene asignación directa activa', async () => {
    const { service } = createService({
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(service.getEffectiveCrudAuthorization(
      { sub: 7, roleId: 2 }, 'ADMIN_DAT_FORM', 'dat-form',
    )).resolves.toMatchObject({ accesoTotal: true });
  });

  it('no hereda ACCESO_TOTAL de rol cuando usuario tiene grupo directo activo', async () => {
    const { service } = createService({
      userGroups: [{ IDGRUPMOD_FRONT: 42, ACTIVO: true }],
      roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
    });
    await expect(service.getEffectiveCrudAuthorization(
      { sub: 7, roleId: 2 }, 'PV_CAJAS', 'dat-form',
    )).resolves.toMatchObject({
      accesoTotal: false,
      permissions: { canRead: false, canCreate: false, canUpdate: false, canDelete: false },
    });
  });

  it('deniega identidades inválidas sin consultar grupos', async () => {
    const { service, userFind, roleFind } = createService();
    await expect(service.getEffectiveCrudAuthorization(
      { sub: 'invalid', roleId: 2 }, 'ADMIN_DAT_FORM', 'dat-form',
    )).resolves.toEqual({
      accesoTotal: false,
      permissions: { canRead: false, canCreate: false, canUpdate: false, canDelete: false },
    });
    expect(userFind).not.toHaveBeenCalled();
    expect(roleFind).not.toHaveBeenCalled();
  });
});

describe('Consulta Estado por grupo efectivo', () => {
  it.each([true, false])(
    'respeta asignacion individual de Calidad, incluida = %p',
    async (included) => {
      const { service } = createService({
        userGroups: [{ IDGRUPMOD_FRONT: 42, ACTIVO: true }],
        roleGroups: [{ IDGRUPMOD_FRONT: 0, ACTIVO: true }],
      });
      const mod = {
        IDMOD_FRONT: 12,
        CODIGO: 'DAT_JAO_ORD_ESTADO',
        NOMBRE: 'Estado',
      };
      const query = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest
          .fn()
          .mockResolvedValue(
            included ? [{ MODULO: mod }, { MODULO: mod }] : [],
          ),
      };
      Object.assign(service, {
        rolRepo: { findOne: async () => ({ NOMBRE: 'CONTROL DE CALIDAD' }) },
        modFrontRepo: { findOne: async () => mod },
        gfmRepo: { createQueryBuilder: () => query },
      });
      const menu = await service.getFrontMenu(20, 15008);
      expect(menu.map((m) => m.codigo)).toEqual(included ? [mod.CODIGO] : []);
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('IN'),
        { ids: [42] },
      );
    },
  );
});
