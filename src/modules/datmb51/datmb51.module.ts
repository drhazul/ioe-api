import { AccessModule } from '../access/access.module';
import { MbBranchAccess } from '../access/mb-branch-access';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Datmb51Controller } from './datmb51.controller';
import { DatMb51SearchController } from './dat-mb51.controller';
import { Datmb51Service } from './datmb51.service';
import { Datmb51Entity } from './datmb51.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([Datmb51Entity])],
  controllers: [Datmb51Controller, DatMb51SearchController],
  providers: [MbBranchAccess, Datmb51Service],
})
export class Datmb51Module {}
