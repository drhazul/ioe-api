import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { OrdenesTrabajoController } from './ordenes-trabajo.controller';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

@Module({
  imports: [AuditModule, AccessModule],
  controllers: [OrdenesTrabajoController],
  providers: [OrdenesTrabajoService],
})
export class OrdenesTrabajoModule {}
