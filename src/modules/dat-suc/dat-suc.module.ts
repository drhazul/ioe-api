import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatSucController } from './dat-suc.controller';
import { DatSucService } from './dat-suc.service';
import { DatSucEntity } from './dat-suc.entity';
import { AccessModule } from '../access/access.module';
import { DatSucCrudGuard } from './dat-suc-crud.guard';

@Module({
  imports: [TypeOrmModule.forFeature([DatSucEntity]), AccessModule],
  controllers: [DatSucController],
  providers: [DatSucService, DatSucCrudGuard],
})
export class DatSucModule {}
