import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CreateEmpresaDto } from './dto/create-empresa.dto';
import { UpdateEmpresaDto } from './dto/update-empresa.dto';
import { EmpresasService } from './empresas.service';

@ApiTags('empresas')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('empresas')
export class EmpresasController {
  constructor(private readonly service: EmpresasService) {}

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(Number(id));
  }

  @Post()
  @UseGuards(ExplicitFrontTotalGuard)
  create(@Body() dto: CreateEmpresaDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(ExplicitFrontTotalGuard)
  update(@Param('id') id: string, @Body() dto: UpdateEmpresaDto) {
    return this.service.update(Number(id), dto);
  }

  @Delete(':id')
  @UseGuards(ExplicitFrontTotalGuard)
  remove(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }
}
