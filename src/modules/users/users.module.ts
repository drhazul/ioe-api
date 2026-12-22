import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsuarioEntity } from './usuario.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AccessModule } from '../access/access.module';
import { UsersCrudGuard } from './users-crud.guard';

@Module({
  imports: [TypeOrmModule.forFeature([UsuarioEntity]), AccessModule],
  controllers: [UsersController],
  providers: [UsersService, UsersCrudGuard],
  exports: [TypeOrmModule, UsersService],
})
export class UsersModule {}
