import { JrqWriteGuard } from '../jrq/jrq-write.guard';
import { AccessModule } from '../access/access.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JrqSclaController } from './jrqscla.controller';
import { JrqSclaService } from './jrqscla.service';
import { JrqSclaEntity } from './jrqscla.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([JrqSclaEntity])],
  controllers: [JrqSclaController],
  providers: [JrqWriteGuard, JrqSclaService],
})
export class JrqSclaModule {}
