import 'reflect-metadata';
import { resolve } from 'node:path';
import { Module, Controller, Get, Post, UseGuards, ForbiddenException } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as jwt from 'jsonwebtoken';
import * as dotenv from 'dotenv';
import { DatabaseModule } from '../../src/config/database.module';
import { UsersModule } from '../../src/modules/users/users.module';
import { UsersService } from '../../src/modules/users/users.service';
import { DeptosModule } from '../../src/modules/deptos/deptos.module';
import { DatSucModule } from '../../src/modules/dat-suc/dat-suc.module';
import { AccessModule } from '../../src/modules/access/access.module';
import { AccessService } from '../../src/modules/access/access.service';
import { AuditModule } from '../../src/modules/audit/audit.module';
import { OrdenesTrabajoModule } from '../../src/modules/ordenes-trabajo/ordenes-trabajo.module';
import { JwtStrategy } from '../../src/modules/auth/jwt.strategy';
import { SessionTimeoutService } from '../../src/modules/auth/session-timeout.service';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { CurrentUser } from '../../src/common/decorators/current-user.decorator';
import type { JwtPayload } from '../../src/modules/auth/jwt.strategy';

const EXPECTED_DEV = { host: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO' };
const USER_IDS = [9003, 29037, 29064];
const envPath = resolve(process.cwd(), '.env');
dotenv.config({ path: envPath });

function assertDevTuple() {
  const actual = {
    host: String(process.env.DB_HOST ?? '').trim(),
    port: Number(process.env.DB_PORT ?? 1433),
    database: String(process.env.DB_NAME ?? '').trim().toUpperCase(),
  };
  if (actual.host !== EXPECTED_DEV.host || actual.port !== EXPECTED_DEV.port || actual.database !== EXPECTED_DEV.database) {
    throw new Error('Blocked: expected DEV tuple 172.16.100.40:1434 / IOEDESARROLLO');
  }
}
assertDevTuple();

@Controller('crud-parity-probe')
@UseGuards(JwtAuthGuard)
class CrudParityProbeController {
  constructor(private readonly access: AccessService) {}

  @Get('snapshot')
  async snapshot(@CurrentUser() user: JwtPayload) {
    const permissions = await this.access.getEffectiveCrudPermissions(user, 'DAT_JAO_ORD', 'ordenes-trabajo', true);
    const enviarPermissions = await this.access.getEffectiveCrudPermissions(user, 'DAT_JAO_ORD_ENVIAR', 'ordenes-trabajo', true);
    const branch = await this.access.getUserBranchScope(user, 'DAT_JAO_ORD');
    return { userId: Number(user.sub), roleId: Number(user.roleId), homeSuc: user.suc, permissions, enviarPermissions, branch };
  }

  @Post('update')
  async update(@CurrentUser() user: JwtPayload) {
    const permissions = await this.access.getEffectiveCrudPermissions(user, 'DAT_JAO_ORD', 'ordenes-trabajo', true);
    if (!permissions.canRead || !permissions.canUpdate) throw new ForbiddenException('Sin permiso CRUD efectivo para órdenes de trabajo.');
    return { accepted: true, userId: Number(user.sub), roleId: Number(user.roleId) };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: envPath }),
    DatabaseModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    UsersModule,
    DeptosModule,
    DatSucModule,
    AuditModule,
    AccessModule,
    OrdenesTrabajoModule,
  ],
  controllers: [CrudParityProbeController],
  providers: [
    JwtStrategy,
    // DEV no tenía sesiones activas seguras para estos perfiles. JWT strategy,
    // UsersService, roles y CRUD siguen reales; solo aislamos validación sid.
    { provide: SessionTimeoutService, useValue: { assertActiveSession: async (sid: string) => { if (!String(sid).startsWith('codex-readonly-')) throw new Error('test SID rejected'); return { enabled: true }; } } },
  ],
})
class ReadonlyCrudParityModule {}

async function main() {
  const moduleRef = await Test.createTestingModule({ imports: [ReadonlyCrudParityModule] }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  try {
    const config = app.get(ConfigService);
    const actualTuple = {
      host: String(config.get('DB_HOST') ?? '').trim(),
      port: Number(config.get('DB_PORT') ?? 1433),
      database: String(config.get('DB_NAME') ?? '').trim().toUpperCase(),
    };
    if (actualTuple.host !== EXPECTED_DEV.host || actualTuple.port !== EXPECTED_DEV.port || actualTuple.database !== EXPECTED_DEV.database) throw new Error('Blocked: Nest DB config differs from approved DEV tuple');
    const identity = await app.get(DataSource).query('SELECT DB_NAME() AS DB_NAME');
    if (String(identity?.[0]?.DB_NAME ?? '').toUpperCase() !== EXPECTED_DEV.database) throw new Error('Blocked: live SQL identity is not IOEDESARROLLO');

    const users = app.get(UsersService);
    const secret = config.getOrThrow<string>('JWT_SECRET');
    const tokenFor = async (id: number) => {
      const dbUser: any = await users.findAuthById(id);
      if (!dbUser || dbUser.ESTATUS !== 'ACTIVO') throw new Error(`User ${id} is not active`);
      const payload: JwtPayload = {
        idUsuario: dbUser.IDUSUARIO,
        sub: Number(dbUser.IDUSUARIO),
        username: String(dbUser.USERNAME),
        roleId: Number(dbUser.IDROL),
        nivel: Number(dbUser.NIVEL ?? 0),
        suc: dbUser.SUC == null ? null : String(dbUser.SUC),
        mustChangePassword: Boolean(dbUser.FORZAR_CAMBIO_PASS),
        sid: `codex-readonly-${id}`,
      };
      return jwt.sign(payload, secret, { expiresIn: '2m' });
    };

    const results: Record<string, any> = {
      checkedAtUtc: new Date().toISOString(),
      database: { ...actualTuple, identity: identity[0].DB_NAME },
      sessionTimeout: 'assertActiveSession isolated with synthetic SID; no real session row read or changed',
      noTokenStatus: (await request(app.getHttpServer()).get('/crud-parity-probe/snapshot')).status,
      profiles: {},
    };

    for (const id of USER_IDS) {
      const token = await tokenFor(id);
      const auth = { Authorization: `Bearer ${token}` };
      const snapshot = await request(app.getHttpServer()).get('/crud-parity-probe/snapshot').set(auth);
      if (snapshot.status !== 200) throw new Error(`User ${id}: JWT/CRUD probe returned ${snapshot.status}`);
      const update = await request(app.getHttpServer()).post('/crud-parity-probe/update').set(auth).send({});
      const operational = await request(app.getHttpServer()).get('/ordenes-trabajo?panelMode=operativo&page=1&pageSize=1').set(auth);
      const requestedDF04 = await request(app.getHttpServer()).get('/ordenes-trabajo?panelMode=operativo&page=1&pageSize=1&suc=DF04').set(auth);
      const requestedDF01 = await request(app.getHttpServer()).get('/ordenes-trabajo?panelMode=operativo&page=1&pageSize=1&suc=DF01').set(auth);
      // Empty batch is intentionally rejected before the stored procedure. It
      // checks real CRUD and role gates without submitting a commercial change.
      const emptySend = await request(app.getHttpServer()).post('/ordenes-trabajo/enviar/lote').set(auth).send({ iords: [] });
      results.profiles[String(id)] = {
        snapshot: snapshot.body,
        updateProbeStatus: update.status,
        operationalReadStatus: operational.status,
        requestedDF04ReadStatus: requestedDF04.status,
        requestedDF01ReadStatus: requestedDF01.status,
        emptySendBatchStatus: emptySend.status,
        emptySendBatchMessage: emptySend.status >= 400 ? emptySend.body?.message : undefined,
      };
    }

    const rOnly = results.profiles['29064'];
    const condecal = results.profiles['29037'];
    const jefeTaller = results.profiles['9003'];
    if (results.noTokenStatus !== 401 || !rOnly.snapshot.permissions.canRead || rOnly.snapshot.permissions.canUpdate || rOnly.updateProbeStatus !== 403) throw new Error('R-only/JWT assertion failed');
    if (jefeTaller.snapshot.permissions.canUpdate !== true || jefeTaller.updateProbeStatus !== 201 || jefeTaller.operationalReadStatus !== 200 || jefeTaller.requestedDF01ReadStatus !== 200 || jefeTaller.requestedDF04ReadStatus !== 403 || jefeTaller.emptySendBatchStatus !== 400) throw new Error('Jefe Taller CRUD/scope assertion failed');
    if (condecal.snapshot.branch.sucursales.includes('DF04') !== true || condecal.requestedDF04ReadStatus !== 200 || condecal.requestedDF01ReadStatus !== 403 || condecal.emptySendBatchStatus !== 403 || !String(condecal.emptySendBatchMessage).includes('CONDECAL')) throw new Error('CONDECAL role/scope assertion failed');
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await app.close();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
