import { Test, TestingModule } from '@nestjs/testing';
import { DatDetSvrController } from './datdetsvr.controller';
import { DatDetSvrService } from './datdetsvr.service';
import { DatDetSvrAccessGuard } from './datdetsvr-access.guard';
import { AccessService } from '../access/access.service';

describe('DatDetSvrController', () => {
  let controller: DatDetSvrController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DatDetSvrController],
      providers: [
        { provide: AccessService, useValue: { getEffectiveCrudPermissions: jest.fn() } },
        { provide: DatDetSvrAccessGuard, useValue: { canActivate: jest.fn().mockResolvedValue(true) } },
        {
          provide: DatDetSvrService,
          useValue: {},
        },
      ],
    }).compile();

    controller = module.get<DatDetSvrController>(DatDetSvrController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
