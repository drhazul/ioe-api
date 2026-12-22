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
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { FiscalCatalogGuard } from '../access/fiscal-catalog.guard';
import { DatCatUsoService } from './datcatuso.service';
import { CreateDatCatUsoDto } from './dto/create-datcatuso.dto';
import { UpdateDatCatUsoDto } from './dto/update-datcatuso.dto';

@ApiTags('datcatuso')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('datcatuso')
export class DatCatUsoController {
  constructor(private readonly service: DatCatUsoService) {}

  @UseGuards(FiscalCatalogGuard)
  @Get()
  findAll() {
    return this.service.findAll();
  }

  @UseGuards(FiscalCatalogGuard)
  @Get('consulta/:front')
  findForFront() {
    return this.service.findAll();
  }

  @UseGuards(FiscalCatalogGuard)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Post()
  create(@Body() dto: CreateDatCatUsoDto) {
    return this.service.create(dto);
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDatCatUsoDto) {
    return this.service.update(id, dto);
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
