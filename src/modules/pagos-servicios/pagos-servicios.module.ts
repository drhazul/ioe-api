import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PagosServiciosController, PsCrudGuard } from './pagos-servicios.controller';
import { PagosServiciosService } from './pagos-servicios.service';

@Module({
  imports: [AuditModule, AccessModule],
  exports: [PagosServiciosService],
  controllers: [PagosServiciosController],
  providers: [PagosServiciosService, PsCrudGuard],
})
export class PagosServiciosModule {}
