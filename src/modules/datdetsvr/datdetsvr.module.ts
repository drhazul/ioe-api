import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatDetSvrController } from './datdetsvr.controller';
import { DatDetSvrService } from './datdetsvr.service';
import { DatDetSvrEntity } from './datdetsvr.entity';
import { DatContCtrlEntity } from '../datcontctrl/datcontctrl.entity';
import { AccessModule } from '../access/access.module';
import { DatDetSvrAccessGuard } from './datdetsvr-access.guard';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatDetSvrEntity, DatContCtrlEntity])],
  controllers: [DatDetSvrController],
  providers: [DatDetSvrService, DatDetSvrAccessGuard],
})
export class DatDetSvrModule {}
