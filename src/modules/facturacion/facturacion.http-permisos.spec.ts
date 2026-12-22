import 'reflect-metadata';
import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { FacturacionController } from './facturacion.controller';
import { FacturacionService } from './facturacion.service';

describe('Facturación HTTP con FACTURA_VIEW', () => {
  let app: INestApplication;
  const secret = 'test-only-facturacion-secret';
  const modules = {
    getEffectiveCrudPermissions: async (_user:unknown,code:string)=>({canRead:code==='FACTURA_VIEW'}),
    getUserBranchScope: async ()=>({accesoTotal:false,sucursales:['DF01']}),
  };
  const service = new FacturacionService({} as never, {} as never, { get: () => undefined } as never, {} as never, modules as never);
  const folio = jest.spyOn(service as any, 'getFolioData').mockRejectedValue(new NotFoundException('Folio de prueba ausente'));
  const token = jwt.sign({ sub: 9, username: 'TEST', roleId: 12008, nivel: 77777, sid: 'test' }, secret);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })], controllers: [FacturacionController],
      providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } },
        { provide: FacturacionService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => { if (app) await app.close(); });

  it('permite llegar a consulta y deniega modificación', async () => {
    await request(app.getHttpServer()).get('/facturacion/TEST/validar').expect(401);
    await request(app.getHttpServer()).get('/facturacion/TEST/validar').set('Authorization', `Bearer ${token}`).set('x-ioe-vista','consulta').expect(404);
    expect(folio).toHaveBeenCalledTimes(1);
    await request(app.getHttpServer()).patch('/facturacion/TEST/cliente-fiscal').set('Authorization', `Bearer ${token}`).send({}).expect(403);
    expect(folio).toHaveBeenCalledTimes(1);
  });
});
