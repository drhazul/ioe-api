import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { DatCmovController } from './dat-cmov.controller';
import { DatCmovService } from './dat-cmov.service';

@Module({
  imports: [AccessModule],
  controllers: [DatCmovController],
  providers: [DatCmovService],
})
export class DatCmovModule {}
