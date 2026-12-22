import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RolesService } from './roles.service';
import { CreateRolDto } from './dto/create-rol.dto';
import { UpdateRolDto } from './dto/update-rol.dto';
import { UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@ApiTags('roles')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('roles')
export class RolesController {
  constructor(private readonly service: RolesService) {}

  @Get()
  @UseGuards(ExplicitFrontTotalGuard)
  findAll(
    @Query('codigo') codigo?: string,
    @Query('nombre') nombre?: string,
    @Query('activo') activo?: string,
    @Query('iddepo') iddepo?: string,
    @Query('iddepto') iddepto?: string,
  ) {
    return this.service.findAll({ codigo, nombre, activo, iddepo, iddepto });
  }

  @Get(':id')
  @UseGuards(ExplicitFrontTotalGuard)
  findOne(@Param('id') id: string) {
    return this.service.findOne(Number(id));
  }

  @Post()
  @UseGuards(ExplicitFrontTotalGuard, AdminOnlyGuard)
  create(@Body() dto: CreateRolDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(ExplicitFrontTotalGuard, AdminOnlyGuard)
  update(@Param('id') id: string, @Body() dto: UpdateRolDto) {
    return this.service.update(Number(id), dto);
  }

  @Delete(':id')
  @UseGuards(ExplicitFrontTotalGuard, AdminOnlyGuard)
  remove(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }
}
