import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HorarioEntity } from './horario.entity';
import { HorariosController } from './horarios.controller';
import { HorariosService } from './horarios.service';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([HorarioEntity])],
  controllers: [HorariosController],
  providers: [ExplicitFrontTotalGuard, HorariosService],
  exports: [HorariosService],
})
export class HorariosModule {}
