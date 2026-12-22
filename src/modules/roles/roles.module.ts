import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';
import { RolEntity } from './rol.entity';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [TypeOrmModule.forFeature([RolEntity]), AccessModule],
  controllers: [RolesController],
  providers: [RolesService, ExplicitFrontTotalGuard],
  exports: [TypeOrmModule, RolesService],
})
export class RolesModule {}
