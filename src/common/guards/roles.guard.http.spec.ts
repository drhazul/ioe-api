import { CanActivate, Controller, ExecutionContext, Get, INestApplication, Injectable, UseGuards } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Roles } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';

@Injectable()
class SimulatedJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { roleId: 0 };
    return true;
  }
}

@Controller('guard-order')
@UseGuards(SimulatedJwtGuard)
class GuardOrderController {
  @Get('restricted')
  @Roles(0)
  restricted() { return { ok: true }; }

  @Get('open')
  open() { return { ok: true }; }
}

describe('orden HTTP de RolesGuard global y autenticación de controlador', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [GuardOrderController],
      providers: [SimulatedJwtGuard, { provide: APP_GUARD, useClass: RolesGuard }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());

  it('evalúa rol global antes de que el guard del controlador agregue usuario', async () => {
    await request(app.getHttpServer()).get('/guard-order/restricted').expect(403);
    await request(app.getHttpServer()).get('/guard-order/open').expect(200);
  });
});
