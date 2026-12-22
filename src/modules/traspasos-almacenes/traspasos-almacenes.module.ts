import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { TraspasosAlmacenesController } from './traspasos-almacenes.controller';
import { TraspasosAlmacenesCrudGuard } from './traspasos-almacenes-crud.guard';
import { TraspasosAlmacenesService } from './traspasos-almacenes.service';

@Module({
  imports: [AccessModule],
  controllers: [TraspasosAlmacenesController],
  providers: [TraspasosAlmacenesService, TraspasosAlmacenesCrudGuard],
})
export class TraspasosAlmacenesModule {}
