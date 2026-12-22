import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CajaGeneralController } from './caja-general.controller';
import { CajaGeneralService } from './caja-general.service';

@Module({
  imports: [AccessModule, AuditModule],
  controllers: [CajaGeneralController],
  providers: [CajaGeneralService],
})
export class CajaGeneralModule {}
