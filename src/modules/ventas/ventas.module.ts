import { Module } from '@nestjs/common';
import { VentasController } from './ventas.controller';
import { VentasService } from './ventas.service';
import { VentasPdfService } from './ventas-pdf.service';
import { VentasExcelService } from './ventas-excel.service';

@Module({
  controllers: [VentasController],
  providers: [VentasService, VentasPdfService, VentasExcelService],
})
export class VentasModule {}
