import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatRetCtrSvrController } from './datretctrsvr.controller';
import { DatRetCtrSvrService } from './datretctrsvr.service';
import { DatRetCtrSvrEntity } from './datretctrsvr.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatRetCtrSvrEntity])],
  controllers: [DatRetCtrSvrController],
  providers: [ExplicitFrontTotalGuard, DatRetCtrSvrService],
})
export class DatRetCtrSvrModule {}
