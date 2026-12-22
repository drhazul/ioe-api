import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatmodulosController } from './datmodulos.controller';
import { DatmodulosService } from './datmodulos.service';
import { ModFrontEntity } from '../me/entities/mod-front.entity';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [TypeOrmModule.forFeature([ModFrontEntity]), AccessModule],
  controllers: [DatmodulosController],
  providers: [DatmodulosService, ExplicitFrontTotalGuard],
})
export class DatmodulosModule {}
