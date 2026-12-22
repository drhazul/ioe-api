import { AccessModule } from '../access/access.module';
import { MbBranchAccess } from '../access/mb-branch-access';
import { Module } from '@nestjs/common';
import { DatMb52ResumenController } from './dat-mb52.controller';
import { Datmb52Service } from './datmb52.service';

@Module({
  imports: [AccessModule],
  controllers: [DatMb52ResumenController],
  providers: [MbBranchAccess, Datmb52Service],
})
export class Datmb52Module {}
