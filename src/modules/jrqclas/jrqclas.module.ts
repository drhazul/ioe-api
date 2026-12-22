import { JrqWriteGuard } from '../jrq/jrq-write.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JrqClasController } from './jrqclas.controller';
import { JrqClasService } from './jrqclas.service';
import { JrqClasEntity } from './jrqclas.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([JrqClasEntity])],
  controllers: [JrqClasController],
  providers: [JrqWriteGuard, JrqClasService],
})
export class JrqClasModule {}
