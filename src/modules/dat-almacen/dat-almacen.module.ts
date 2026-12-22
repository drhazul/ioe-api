import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessModule } from '../access/access.module';
import { MbBranchAccess } from '../access/mb-branch-access';
import { DatAlmacenController } from './dat-almacen.controller';
import { DatAlmacenEntity } from './dat-almacen.entity';
import { DatAlmacenService } from './dat-almacen.service';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([DatAlmacenEntity])],
  controllers: [DatAlmacenController],
  providers: [DatAlmacenService, MbBranchAccess],
})
export class DatAlmacenModule {}
