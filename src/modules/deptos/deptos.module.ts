import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeptosController } from './deptos.controller';
import { DeptosService } from './deptos.service';
import { DepartamentoEntity } from './departamento.entity';
import { AccessModule } from '../access/access.module';
import { DeptosCrudGuard } from './deptos-crud.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [TypeOrmModule.forFeature([DepartamentoEntity]), AccessModule],
  controllers: [DeptosController],
  providers: [DeptosService, DeptosCrudGuard, ExplicitFrontTotalGuard],
  exports: [TypeOrmModule, DeptosService],
})
export class DeptosModule {}
