import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { FiscalCatalogGuard } from '../access/fiscal-catalog.guard';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatCatRegController } from './datcatreg.controller';
import { DatCatRegService } from './datcatreg.service';
import { DatCatRegEntity } from './datcatreg.entity';

@Module({
  imports: [TypeOrmModule.forFeature([DatCatRegEntity]), AccessModule],
  controllers: [DatCatRegController],
  providers: [DatCatRegService, FiscalCatalogGuard],
})
export class DatCatRegModule {}
