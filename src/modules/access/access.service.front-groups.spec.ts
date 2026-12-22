import { AccessService } from './access.service';
import { GrupmodFrontModEntity } from '../me/entities/grupmod-front-mod.entity';

describe('actualización de módulos de grupo front', () => {
  function setup(current: number[], available = [1, 2, 3], configuredPermissions = 0) {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
      find: jest.fn().mockResolvedValue(current.map((id) => ({ IDMOD_FRONT: id }))),
      query: jest.fn().mockResolvedValue([{ total: configuredPermissions }]),
      delete: jest.fn().mockResolvedValue(undefined),
      create: jest.fn((_entity, row) => row),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const modRepo = { find: jest.fn().mockResolvedValue(available.map((id) => ({ IDMOD_FRONT: id }))) };
    const groupRepo = { findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }) };
    const relationRepo = { manager: { transaction: (fn) => fn(manager) } };
    const service = new AccessService({} as any, {} as any, {} as any, {} as any,
      modRepo as any, groupRepo as any, relationRepo as any, {} as any, {} as any, {} as any, {} as any);
    return { service, manager };
  }

  it('preserva vínculos existentes y solo agrega y elimina diferencias', async () => {
    const { service, manager } = setup([1, 2]);
    expect(await service.setGrupoFrontMods(7, {
      idModFront: [2, 3, 3],
      expectedIdModFront: [1, 2],
    })).toEqual({ idGrupmodFront: 7, idModFront: [2, 3] });
    expect(manager.findOne.mock.calls[0][1].lock.mode).toBe('pessimistic_write');
    expect(manager.delete).toHaveBeenCalledTimes(1);
    expect(manager.delete.mock.calls[0][1].IDMOD_FRONT.value).toEqual([1]);
    expect(manager.save).toHaveBeenCalledWith(GrupmodFrontModEntity, [{ IDGRUPMOD_FRONT: 7, IDMOD_FRONT: 3 }]);
  });

  it('permite solicitudes legadas aditivas sin snapshot y conserva vínculos existentes', async () => {
    const { service, manager } = setup([1, 2]);
    await expect(service.setGrupoFrontMods(7, { idModFront: [1, 2, 3] })).resolves.toEqual({
      idGrupmodFront: 7,
      idModFront: [1, 2, 3],
    });
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledWith(GrupmodFrontModEntity, [
      { IDGRUPMOD_FRONT: 7, IDMOD_FRONT: 3 },
    ]);
  });

  it('rechaza solicitud legada que quitaría un vínculo y evita la pérdida por snapshot ausente', async () => {
    const { service, manager } = setup([1, 2]);
    await expect(
      service.setGrupoFrontMods(7, { idModFront: [2, 3] }),
    ).rejects.toThrow('Envía expectedIdModFront');
    expect(manager.query).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('no reescribe relaciones al repetir selección', async () => {
    const { service, manager } = setup([1, 2]);
    await service.setGrupoFrontMods(7, { idModFront: [1, 2] });
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rechaza módulo inexistente antes de modificar', async () => {
    const { service, manager } = setup([1], [1]);
    await expect(service.setGrupoFrontMods(7, { idModFront: [1, 9] })).rejects.toThrow('No existen módulos front: 9');
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rechaza selección obsoleta sin borrar ni insertar', async () => {
    const { service, manager } = setup([1, 2]);
    await expect(service.setGrupoFrontMods(7, { idModFront: [1, 3], expectedIdModFront: [1] })).rejects.toThrow('El grupo cambió');
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('protege permisos CRUD al quitar un módulo front del grupo', async () => {
    const { service, manager } = setup([1, 2], [1, 2, 3], 1);
    await expect(
      service.setGrupoFrontMods(7, {
        idModFront: [2],
        expectedIdModFront: [1, 2],
      }),
    ).rejects.toThrow('Revoca primero los permisos CRUD');
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('acepta instantánea vigente sin depender del orden', async () => {
    const { service, manager } = setup([1, 2]);
    await service.setGrupoFrontMods(7, { idModFront: [1, 2, 3], expectedIdModFront: [2, 1] });
    expect(manager.save).toHaveBeenCalledTimes(1);
  });
});
