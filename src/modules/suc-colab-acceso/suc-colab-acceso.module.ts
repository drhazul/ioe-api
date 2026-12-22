import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SucColabAccesoController } from './suc-colab-acceso.controller';
import { SucColabAccesoEntity } from './suc-colab-acceso.entity';
import { SucColabAccesoService } from './suc-colab-acceso.service';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([SucColabAccesoEntity])],
  controllers: [SucColabAccesoController],
  providers: [ExplicitFrontTotalGuard, SucColabAccesoService],
})
export class SucColabAccesoModule {}
