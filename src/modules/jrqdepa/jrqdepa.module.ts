import { JrqWriteGuard } from '../jrq/jrq-write.guard';
import { AccessModule } from '../access/access.module';
import { JrqController } from '../jrq/jrq.controller';
import { JrqService } from '../jrq/jrq.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JrqDepaController } from './jrqdepa.controller';
import { JrqDepaService } from './jrqdepa.service';
import { JrqDepaEntity } from './jrqdepa.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([JrqDepaEntity])],
  controllers: [JrqDepaController, JrqController],
  providers: [JrqWriteGuard, JrqDepaService, JrqService],
})
export class JrqDepaModule {}
