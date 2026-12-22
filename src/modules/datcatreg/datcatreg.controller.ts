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
import { DatCatRegService } from './datcatreg.service';
import { CreateDatCatRegDto } from './dto/create-datcatreg.dto';
import { UpdateDatCatRegDto } from './dto/update-datcatreg.dto';

@ApiTags('datcatreg')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('datcatreg')
export class DatCatRegController {
  constructor(private readonly service: DatCatRegService) {}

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
    return this.service.findOne(Number(id));
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Post()
  create(@Body() dto: CreateDatCatRegDto) {
    return this.service.create(dto);
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDatCatRegDto) {
    return this.service.update(Number(id), dto);
  }

  @UseGuards(AdminOnlyGuard, FiscalCatalogGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }
}
