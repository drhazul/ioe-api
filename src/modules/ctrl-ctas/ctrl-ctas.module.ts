import { Module } from '@nestjs/common';
import { CtrlCtasController } from './ctrl-ctas.controller';
import { CtrlCtasService } from './ctrl-ctas.service';
import { AccessModule } from '../access/access.module';

@Module({
  imports: [AccessModule],
  controllers: [CtrlCtasController],
  providers: [CtrlCtasService],
})
export class CtrlCtasModule {}
