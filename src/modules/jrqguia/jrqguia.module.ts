import { JrqWriteGuard } from '../jrq/jrq-write.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JrqGuiaController } from './jrqguia.controller';
import { JrqGuiaService } from './jrqguia.service';
import { JrqGuiaEntity } from './jrqguia.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([JrqGuiaEntity])],
  controllers: [JrqGuiaController],
  providers: [JrqWriteGuard, JrqGuiaService],
})
export class JrqGuiaModule {}
