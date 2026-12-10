import { Module } from '@nestjs/common';
import { TraspasosAlmacenesController } from './traspasos-almacenes.controller';
import { TraspasosAlmacenesService } from './traspasos-almacenes.service';

@Module({
  controllers: [TraspasosAlmacenesController],
  providers: [TraspasosAlmacenesService],
})
export class TraspasosAlmacenesModule {}
