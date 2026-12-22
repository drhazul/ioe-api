import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatRetDetEfecSvrController } from './datretdetefecsvr.controller';
import { DatRetDetEfecSvrService } from './datretdetefecsvr.service';
import { DatRetDetEfecSvrEntity } from './datretdetefecsvr.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatRetDetEfecSvrEntity])],
  controllers: [DatRetDetEfecSvrController],
  providers: [ExplicitFrontTotalGuard, DatRetDetEfecSvrService],
})
export class DatRetDetEfecSvrModule {}
