import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { DatmodulosService } from './datmodulos.service';
import { CreateDatmoduloDto } from './dto/create-datmodulo.dto';
import { UpdateDatmoduloDto } from './dto/update-datmodulo.dto';

@ApiTags('datmodulos')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('datmodulos')
export class DatmodulosController {
  constructor(private readonly service: DatmodulosService) {}

  @Get()
  @UseGuards(ExplicitFrontTotalGuard)
  findAll(
    @Query('codigo') codigo?: string,
    @Query('depto') depto?: string,
    @Query('nombre') nombre?: string,
  ) {
    return this.service.findAll({ codigo, depto, nombre });
  }

  @Get(':codigo')
  @UseGuards(ExplicitFrontTotalGuard)
  findOne(@Param('codigo') codigo: string) {
    return this.service.findOne(codigo);
  }

  @Post()
  @UseGuards(AdminOnlyGuard)
  create(@Body() dto: CreateDatmoduloDto) {
    return this.service.create(dto);
  }

  @Patch(':codigo')
  @UseGuards(AdminOnlyGuard)
  update(@Param('codigo') codigo: string, @Body() dto: UpdateDatmoduloDto) {
    return this.service.update(codigo, dto);
  }

  @Delete(':codigo')
  @UseGuards(AdminOnlyGuard)
  remove(@Param('codigo') codigo: string) {
    return this.service.remove(codigo);
  }
}
