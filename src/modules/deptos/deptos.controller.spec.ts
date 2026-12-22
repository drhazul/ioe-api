import { Test, TestingModule } from '@nestjs/testing';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DeptosController } from './deptos.controller';
import { DeptosModule } from './deptos.module';
import { DeptosService } from './deptos.service';
import { DeptosCrudGuard } from './deptos-crud.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

describe('DeptosController', () => {
  let controller: DeptosController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DeptosController],
      providers: [
        {
          provide: DeptosService,
          useValue: {
            findAll: jest.fn(),
            findOne: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            remove: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(DeptosCrudGuard)
      .useValue({ canActivate: jest.fn().mockResolvedValue(true) })
      .overrideGuard(ExplicitFrontTotalGuard)
      .useValue({ canActivate: jest.fn().mockResolvedValue(true) })
      .compile();

    controller = module.get<DeptosController>(DeptosController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it.each([
    ['findAllAdmin', 'admin', 'GET'],
    ['findOneAdmin', 'admin/:id', 'GET'],
    ['createAdmin', 'admin', 'POST'],
    ['updateAdmin', 'admin/:id', 'PATCH'],
    ['removeAdmin', 'admin/:id', 'DELETE'],
  ] as const)('mounts %s at guarded /deptos/%s', (methodName, path, method) => {
    const handler = (DeptosController.prototype as any)[methodName];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      {
        GET: RequestMethod.GET,
        POST: RequestMethod.POST,
        PATCH: RequestMethod.PATCH,
        DELETE: RequestMethod.DELETE,
      }[method],
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(DeptosCrudGuard);
  });

  it.each(['findAll', 'findOne'] as const)(
    'requires explicit total access for direct legacy catalog route %s',
    (methodName) => {
      const handler = (DeptosController.prototype as any)[methodName];
      const guards = Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
      expect(guards).toContain(ExplicitFrontTotalGuard);
    },
  );

  it.each(['create', 'update', 'remove'] as const)(
    'guards legacy write %s with the same CRUD contract',
    (methodName) => {
      const handler = (DeptosController.prototype as any)[methodName];
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(DeptosCrudGuard);
    },
  );

  it('registers the total-access guard in the feature module', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, DeptosModule),
    ).toContain(ExplicitFrontTotalGuard);
  });
});
