import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatContCtrlController } from './datcontctrl.controller';
import { DatContCtrlService } from './datcontctrl.service';
import { DatContCtrlEntity } from './datcontctrl.entity';
import { DatDetSvrEntity } from '../datdetsvr/datdetsvr.entity';
import { AccessModule } from '../access/access.module';
import { DatContCtrlAccessGuard } from './datcontctrl-access.guard';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatContCtrlEntity, DatDetSvrEntity])],
  controllers: [DatContCtrlController],
  providers: [DatContCtrlService, DatContCtrlAccessGuard],
})
export class DatContCtrlModule {}
