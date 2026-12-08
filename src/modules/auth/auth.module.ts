import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UsuarioTokenEntity } from './usuario-token.entity';
import { JwtStrategy } from './jwt.strategy';
import { UsuarioSesionEntity } from './usuario-sesion.entity';
import { UsuarioSesionTimeoutConfigEntity } from './usuario-sesion-timeout-config.entity';
import { SessionTimeoutService } from './session-timeout.service';
import { SessionTimeoutController } from './session-timeout.controller';

@Module({
  imports: [
    UsersModule,
    AuditModule,
    TypeOrmModule.forFeature([
      UsuarioTokenEntity,
      UsuarioSesionEntity,
      UsuarioSesionTimeoutConfigEntity,
    ]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: (config.get<string>('JWT_EXPIRES_IN') ?? '15m') as any,
        },
      }),
    }),
  ],
  controllers: [AuthController, SessionTimeoutController],
  providers: [
    AuthService,
    JwtStrategy,
    SessionTimeoutService,
    AdminOnlyGuard,
  ],
  exports: [AuthService],
})
export class AuthModule {}
