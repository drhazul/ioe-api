import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { SugeridosController } from './sugeridos.controller';
import { SugeridosAccessGuard } from './sugeridos-access.guard';
import { SugeridosService } from './sugeridos.service';

@Module({
  imports: [AccessModule],
  controllers: [SugeridosController],
  providers: [SugeridosService, SugeridosAccessGuard],
})
export class SugeridosModule {}
