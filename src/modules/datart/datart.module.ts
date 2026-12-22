import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatArtController } from './datart.controller';
import { DatArtService } from './datart.service';
import { DatArtEntity } from './datart.entity';
import { AccessModule } from '../access/access.module';
import { DatArtAccess } from './datart-access';

@Module({
  imports: [TypeOrmModule.forFeature([DatArtEntity]), AccessModule],
  controllers: [DatArtController],
  providers: [DatArtService, DatArtAccess],
})
export class DatArtModule {}
