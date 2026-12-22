import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatRetDetSvrController } from './datretdetsvr.controller';
import { DatRetDetSvrService } from './datretdetsvr.service';
import { DatRetDetSvrEntity } from './datretdetsvr.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatRetDetSvrEntity])],
  controllers: [DatRetDetSvrController],
  providers: [ExplicitFrontTotalGuard, DatRetDetSvrService],
})
export class DatRetDetSvrModule {}
