import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FactClientShpController } from './factclientshp.controller';
import { FactClientShpService } from './factclientshp.service';
import { FactClientShpEntity } from './factclientshp.entity';
import { AccessModule } from '../access/access.module';

@Module({
  imports: [TypeOrmModule.forFeature([FactClientShpEntity]), AccessModule],
  controllers: [FactClientShpController],
  providers: [FactClientShpService],
  exports: [FactClientShpService],
})
export class FactClientShpModule {}
