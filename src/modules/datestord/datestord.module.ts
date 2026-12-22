import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatEstOrdController } from './datestord.controller';
import { DatEstOrdService } from './datestord.service';
import { DatEstOrdEntity } from './datestord.entity';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { AccessModule } from '../access/access.module';

@Module({
  imports: [TypeOrmModule.forFeature([DatEstOrdEntity]), AccessModule],
  controllers: [DatEstOrdController],
  providers: [DatEstOrdService, ExplicitFrontTotalGuard],
})
export class DatEstOrdModule {}
