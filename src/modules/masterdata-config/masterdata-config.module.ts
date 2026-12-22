import { Module } from '@nestjs/common';
import { MasterdataConfigController } from './masterdata-config.controller';
import { MasterdataConfigService } from './masterdata-config.service';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [AccessModule],
  controllers: [MasterdataConfigController],
  providers: [MasterdataConfigService, ExplicitFrontTotalGuard],
})
export class MasterdataConfigModule {}
