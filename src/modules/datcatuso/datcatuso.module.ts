import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { FiscalCatalogGuard } from '../access/fiscal-catalog.guard';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatCatUsoController } from './datcatuso.controller';
import { DatCatUsoService } from './datcatuso.service';
import { DatCatUsoEntity } from './datcatuso.entity';

@Module({
  imports: [TypeOrmModule.forFeature([DatCatUsoEntity]), AccessModule],
  controllers: [DatCatUsoController],
  providers: [DatCatUsoService, FiscalCatalogGuard],
})
export class DatCatUsoModule {}
