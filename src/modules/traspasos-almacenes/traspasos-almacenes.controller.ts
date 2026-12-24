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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TraspasosAlmacenesCrudGuard } from './traspasos-almacenes-crud.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { CreateTraspasoAlmacenDto } from './dto/create-traspaso-almacen.dto';
import { AddTraspasoArticulosDto } from './dto/add-traspaso-articulos.dto';
import { TraspasosAlmacenesQueryDto } from './dto/traspasos-almacenes-query.dto';
import { UpdateTraspasoEstatusDto } from './dto/update-traspaso-estatus.dto';
import { UpdateTraspasoArticuloDto } from './dto/update-traspaso-articulo.dto';
import { UpdateTraspasoSeleccionDto } from './dto/update-traspaso-seleccion.dto';
import { TraspasosAlmacenesService } from './traspasos-almacenes.service';

@ApiTags('traspasos-almacenes')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, TraspasosAlmacenesCrudGuard)
@Controller('traspasos-almacenes')
export class TraspasosAlmacenesController {
  constructor(private readonly service: TraspasosAlmacenesService) {}

  @Get()
  findAll(
    @Query() query: TraspasosAlmacenesQueryDto,
    @Query('front') front: string | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findAll(query, user, front);
  }

  @Get('insumos-historial')
  findInsumoHistory(
    @Query() filtros: Record<string, string>,
    @Query('front') front: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findInsumoHistory(filtros, user, front);
  }

  @Get('insumos-historial/colaboradores')
  findInsumoHistoryCollaborators(
    @Query() filtros: Record<string, string>,
    @Query('front') front: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findInsumoHistoryCollaborators(filtros, user, front);
  }

  @Get('insumos-historial/resumen')
  findInsumoHistorySummary(
    @Query('suc') suc: string,
    @Query('front') front: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findInsumoHistorySummary(suc, user, front);
  }

  @Post('insumos-descargar')
  downloadWorkshopSupplies(
    @Body()
    body: {
      sucursal: string;
      tipo: string;
      articulos: Array<{
        art: string;
        cantidad: number;
        colaboradorId: string;
      }>;
    },
    @Query('front') front: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.downloadWorkshopSupplies(body, user, front);
  }

  @Get('historial')
  findHistory(
    @CurrentUser() user: JwtPayload,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.findHistory(page, limit, user);
  }

  @Get('catalogos/sucursales')
  findBranches(@CurrentUser() user: JwtPayload) {
    return this.service.findBranches(user);
  }

  @Post()
  create(
    @Body() dto: CreateTraspasoAlmacenDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.create(dto, user);
  }

  @Get('documentos-fuente')
  findSourceDocument(
    @Query('doc') doc: string,
    @Query('almSal') almSal: string,
    @Query('almEnt') almEnt: string,
    @Query('sucSal') sucSal: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findSourceDocument(doc, almSal, almEnt, sucSal, user);
  }

  @Post(':doc/articulos')
  addArticles(
    @Param('doc') doc: string,
    @Body() dto: AddTraspasoArticulosDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addArticles(doc, dto, user);
  }

  @Get(':doc/articulos')
  findArticles(
    @Param('doc') doc: string,
    @Query() filtros: Record<string, string>,
    @Query('front') front: string | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findArticles(doc, user, filtros, front);
  }

  @Patch(':doc/articulos/seleccion')
  updateArticleSelection(
    @Param('doc') doc: string,
    @Body() dto: UpdateTraspasoSeleccionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateArticleSelection(doc, dto, user);
  }

  @Patch(':doc/articulos/:idpd')
  updateArticle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Body() dto: UpdateTraspasoArticuloDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateArticle(doc, idpd, dto, user);
  }

  @Delete(':doc/articulos/:idpd')
  removeArticle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeArticle(doc, idpd, user);
  }

  @Patch(':doc/estatus')
  updateStatus(
    @Param('doc') doc: string,
    @Body() dto: UpdateTraspasoEstatusDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateStatus(doc, dto, user);
  }
}
