import { AccessModule } from '../access/access.module';
import { RetirosGuard } from './retiros.guard';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { RetirosCatalogosController } from './retiros-catalogos.controller';
import { RetirosController } from './retiros.controller';
import { RetirosService } from './retiros.service';

@Module({
  imports: [AuditModule, AccessModule],
  controllers: [RetirosController, RetirosCatalogosController],
  providers: [RetirosService, RetirosGuard],
})
export class RetirosModule {}
