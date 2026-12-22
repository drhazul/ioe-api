import { Module } from '@nestjs/common';
import { MeModule } from '../me/me.module';
import { AccessModule } from '../access/access.module';
import { VentasAccessGuard } from './ventas-access.guard';
import { VentasController } from './ventas.controller';
import { VentasService } from './ventas.service';
import { VentasPdfService } from './ventas-pdf.service';
import { VentasExcelService } from './ventas-excel.service';

@Module({
  imports: [MeModule, AccessModule],
  controllers: [VentasController],
  providers: [VentasAccessGuard, VentasService, VentasPdfService, VentasExcelService],
})
export class VentasModule {}
