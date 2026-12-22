import { AccessModule } from '../access/access.module';
import { DevolucionesProveedorAccessGuard } from './devoluciones-proveedor-access.guard';
import { Module } from '@nestjs/common';
import { DevolucionesProveedorController } from './devoluciones-proveedor.controller';
import { DevolucionesProveedorService } from './devoluciones-proveedor.service';

@Module({
  imports: [AccessModule],
  controllers: [DevolucionesProveedorController],
  providers: [DevolucionesProveedorService, DevolucionesProveedorAccessGuard],
  exports: [DevolucionesProveedorService],
})
export class DevolucionesProveedorModule {}
