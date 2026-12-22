import { Module } from '@nestjs/common';
import { OrdFlujoVisController } from './ord-flujo-vis.controller';
import { OrdFlujoVisService } from './ord-flujo-vis.service';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [AccessModule],
  controllers: [OrdFlujoVisController],
  providers: [OrdFlujoVisService, ExplicitFrontTotalGuard],
})
export class OrdFlujoVisModule {}
