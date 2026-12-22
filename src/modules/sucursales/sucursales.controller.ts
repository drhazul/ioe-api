import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CreateSucursalDto } from './dto/create-sucursal.dto';
import { UpdateSucursalDto } from './dto/update-sucursal.dto';
import { SucursalesLoggingInterceptor } from './sucursales-logging.interceptor';
import { SucursalesService } from './sucursales.service';
import { SucursalesCrudGuard } from './sucursales-crud.guard';

@ApiTags('sucursales')
@ApiBearerAuth('jwt-auth')
@UseInterceptors(SucursalesLoggingInterceptor)
@Controller('sucursales')
export class SucursalesController {
  constructor(private readonly service: SucursalesService) {}

  @Get()
  @UseGuards(JwtAuthGuard, SucursalesCrudGuard)
  findAll() {
    return this.service.findAll();
  }

  @Get('administracion/lista')
  @UseGuards(JwtAuthGuard, SucursalesCrudGuard)
  findAdministrativeList() {
    return this.service.findAll();
  }

  @Post()
  @UseGuards(JwtAuthGuard, SucursalesCrudGuard)
  create(@Body() dto: CreateSucursalDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, SucursalesCrudGuard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSucursalDto,
  ) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, SucursalesCrudGuard)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
