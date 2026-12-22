import { RecepcionesAccessGuard } from './recepciones-access.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { RecepcionesController } from './recepciones.controller';
import { RecepcionesService } from './recepciones.service';

@Module({
  imports: [AccessModule],
  controllers: [RecepcionesController],
  providers: [RecepcionesService, RecepcionesAccessGuard],
})
export class RecepcionesModule {}
