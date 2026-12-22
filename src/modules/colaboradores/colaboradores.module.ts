import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HorarioEntity } from '../horarios/horario.entity';
import { IncidenciasVacacionesModule } from '../incidencias-vacaciones/incidencias-vacaciones.module';
import { SucursalesModule } from '../sucursales/sucursales.module';
import { LogsAuditoriaEntity } from '../sucursales/logs-auditoria.entity';
import { SucursalEntity } from '../sucursales/sucursal.entity';
import { ColaboradorSucursalEntity } from './colaborador-sucursal.entity';
import { ColaboradorEntity } from './colaborador.entity';
import { ColaboradoresController } from './colaboradores.controller';
import { ColaboradoresLoggingInterceptor } from './colaboradores-logging.interceptor';
import { ColaboradoresService } from './colaboradores.service';

@Module({
  imports: [
    AccessModule,
    IncidenciasVacacionesModule,
    SucursalesModule,
    TypeOrmModule.forFeature([
      ColaboradorEntity,
      ColaboradorSucursalEntity,
      HorarioEntity,
      SucursalEntity,
      LogsAuditoriaEntity,
    ]),
  ],
  controllers: [ColaboradoresController],
  providers: [
    ExplicitFrontTotalGuard,
    ColaboradoresService,
    ColaboradoresLoggingInterceptor,
  ],
})
export class ColaboradoresModule {}
