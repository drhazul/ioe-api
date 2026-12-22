import { JrqWriteGuard } from '../jrq/jrq-write.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JrqSubdController } from './jrqsubd.controller';
import { JrqSubdService } from './jrqsubd.service';
import { JrqSubdEntity } from './jrqsubd.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([JrqSubdEntity])],
  controllers: [JrqSubdController],
  providers: [JrqWriteGuard, JrqSubdService],
})
export class JrqSubdModule {}
