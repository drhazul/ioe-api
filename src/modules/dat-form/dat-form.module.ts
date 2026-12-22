import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { DatFormController } from './dat-form.controller';
import { DatFormService } from './dat-form.service';
import { DatFormAdminGuard } from './dat-form-admin.guard';

@Module({
  imports: [AccessModule],
  controllers: [DatFormController],
  providers: [DatFormService, DatFormAdminGuard],
})
export class DatFormModule {}
