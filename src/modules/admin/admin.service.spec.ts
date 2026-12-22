import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { GrupmodFrontModEntity } from '../me/entities/grupmod-front-mod.entity';
import { GrupmodFrontEntity } from '../me/entities/grupmod-front.entity';
import { ModFrontEntity } from '../me/entities/mod-front.entity';
import { RolGrupModuloPermEntity } from '../me/entities/rol-grup-modulo-perm.entity';
import { RolGrupmodFrontEntity } from '../me/entities/rol-grupmod-front.entity';
import { GrupModuloEntity } from './entities/grup-modulo.entity';
import { GrupmodModuloEntity } from './entities/grupmod-modulo.entity';
import { ModuloEntity } from './entities/modulo.entity';
import { AdminService } from './admin.service';

const mockRepository = {
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  delete: jest.fn(),
  remove: jest.fn(),
};

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        {
          provide: getRepositoryToken(ModuloEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(GrupmodModuloEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(GrupmodFrontEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(ModFrontEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(GrupmodFrontModEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(RolGrupmodFrontEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(RolGrupModuloPermEntity),
          useValue: mockRepository,
        },
        {
          provide: getRepositoryToken(GrupModuloEntity),
          useValue: mockRepository,
        },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('propaga fallo de inserción dentro de la misma transacción del borrado', async () => {
    const transactionRepo = {
      delete: jest.fn().mockResolvedValue({}),
      create: jest.fn((row) => row),
      save: jest.fn().mockRejectedValue(new Error('fallo de inserción')),
    };
    const transaction = jest.fn(async (fn) => fn({ findOne: async () => ({}), find: async () => [{ IDGRUPMOD_FRONT: 2 }], getRepository: () => transactionRepo }));
    (mockRepository as any).manager = { transaction };

    await expect(service.setFrontGroups(5, { groupIds: [2] })).rejects.toThrow('fallo de inserción');
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transactionRepo.delete).toHaveBeenCalledWith({ IDROL: 5 });
    expect(transactionRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rechaza grupos inexistentes antes de borrar y admite cero especial', async () => {
    const repo = { delete: jest.fn(), create: jest.fn((row) => row), save: jest.fn() };
    (mockRepository as any).manager = { transaction: async (fn) => fn({ findOne: async () => ({}), find: async () => [], getRepository: () => repo }) };
    await expect(service.setFrontGroups(5, { groupIds: [0, 999] })).rejects.toThrow('Grupos front no existen: 999');
    expect(repo.delete).not.toHaveBeenCalled();
    await expect(service.setFrontGroups(5, { groupIds: [0] })).resolves.toMatchObject({ accesoTotal: true });
    expect(repo.delete).toHaveBeenCalledTimes(1);
  });

  it('rechaza rol inexistente antes de modificar relaciones', async () => {
    const repo = { delete: jest.fn() };
    (mockRepository as any).manager = { transaction: async (fn) => fn({ findOne: async () => null, getRepository: () => repo }) };
    await expect(service.setFrontGroups(999, { groupIds: [0] })).rejects.toThrow('ROL 999 no existe');
    expect(repo.delete).not.toHaveBeenCalled();
  });
});
