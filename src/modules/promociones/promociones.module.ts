import { Module } from '@nestjs/common';
import { PromocionesController } from './promociones.controller';
import { PromocionesService } from './promociones.service';
import { AccessModule } from '../access/access.module';

@Module({
  imports: [AccessModule],
  controllers: [PromocionesController],
  providers: [PromocionesService],
  exports: [PromocionesService],
})
export class PromocionesModule {}
