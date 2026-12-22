import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PvDevolucionesController } from './pv-devoluciones.controller';
import { PvDevolucionesService } from './pv-devoluciones.service';

@Module({
  imports: [AuditModule, AccessModule],
  controllers: [PvDevolucionesController],
  providers: [PvDevolucionesService],
  exports: [PvDevolucionesService],
})
export class PvDevolucionesModule {}
