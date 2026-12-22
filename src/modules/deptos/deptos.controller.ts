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
import { DeptosService } from './deptos.service';
import { CreateDepartamentoDto } from './dto/create-departamento.dto';
import { UpdateDepartamentoDto } from './dto/update-departamento.dto';
import { UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DeptosCrudGuard } from './deptos-crud.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@ApiTags('deptos')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('deptos')
export class DeptosController {
  constructor(private readonly service: DeptosService) {}

  @Get()
  @UseGuards(ExplicitFrontTotalGuard)
  findAll(@Query('nombre') nombre?: string, @Query('activo') activo?: string) {
    return this.service.findAll({ nombre, activo });
  }

  // Administrative routes share the same permission contract as legacy writes.
  @UseGuards(DeptosCrudGuard)
  @Get('admin')
  findAllAdmin(@Query('nombre') nombre?: string, @Query('activo') activo?: string) {
    return this.service.findAll({ nombre, activo });
  }

  @UseGuards(DeptosCrudGuard)
  @Get('admin/:id')
  findOneAdmin(@Param('id') id: string) {
    return this.service.findOne(Number(id));
  }

  @UseGuards(DeptosCrudGuard)
  @Post('admin')
  createAdmin(@Body() dto: CreateDepartamentoDto) {
    return this.service.create(dto);
  }

  @UseGuards(DeptosCrudGuard)
  @Patch('admin/:id')
  updateAdmin(@Param('id') id: string, @Body() dto: UpdateDepartamentoDto) {
    return this.service.update(Number(id), dto);
  }

  @UseGuards(DeptosCrudGuard)
  @Delete('admin/:id')
  removeAdmin(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }

  @Get(':id')
  @UseGuards(ExplicitFrontTotalGuard)
  findOne(@Param('id') id: string) {
    return this.service.findOne(Number(id));
  }

  @UseGuards(DeptosCrudGuard)
  @Post()
  create(@Body() dto: CreateDepartamentoDto) {
    return this.service.create(dto);
  }

  @UseGuards(DeptosCrudGuard)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDepartamentoDto) {
    return this.service.update(Number(id), dto);
  }

  @UseGuards(DeptosCrudGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }
}
