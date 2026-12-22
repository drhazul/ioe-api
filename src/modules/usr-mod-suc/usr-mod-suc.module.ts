import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsrModSucController } from './usr-mod-suc.controller';
import { UsrModSucService } from './usr-mod-suc.service';
import { UsrModSucEntity } from './usr-mod-suc.entity';

@Module({
  imports: [AccessModule, TypeOrmModule.forFeature([UsrModSucEntity])],
  controllers: [UsrModSucController],
  providers: [ExplicitFrontTotalGuard, UsrModSucService],
})
export class UsrModSucModule {}
