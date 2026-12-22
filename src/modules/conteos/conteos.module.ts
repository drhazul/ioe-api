import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConteosService } from './conteos.service';
import { ConteosController } from './conteos.controller';
import { DatDetSvrEntity } from '../datdetsvr/datdetsvr.entity';
import { DatContCtrlEntity } from '../datcontctrl/datcontctrl.entity';
import { AccessModule } from '../access/access.module';
import { ConteosAccessGuard } from './conteos-access.guard';

@Module({
  imports: [
    AccessModule,
    TypeOrmModule.forFeature([
      DatDetSvrEntity,
      DatContCtrlEntity,
    ]),
  ],
  controllers: [ConteosController],
  providers: [ConteosService, ConteosAccessGuard],
})
export class ConteosModule {}
