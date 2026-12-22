import { TransferenciasAccessGuard } from './transferencias-access.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TranCtrDocpreEntity } from './entities/tran-ctr-docpre.entity';
import { TranDetArtEntity } from './entities/tran-det-art.entity';
import { TransferenciasController } from './transferencias.controller';
import { TransferenciasService } from './transferencias.service';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([TranCtrDocpreEntity, TranDetArtEntity])],
  controllers: [TransferenciasController],
  providers: [TransferenciasService, TransferenciasAccessGuard],
  exports: [TransferenciasService],
})
export class TransferenciasModule {}
