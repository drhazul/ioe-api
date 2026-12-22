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
import type { JwtPayload } from '../auth/jwt.strategy';
import {
  SugeridoPermissions,
  SugeridosAccessGuard,
} from './sugeridos-access.guard';
import { AddSugeridoDetalleDto } from './dto/add-sugerido-detalle.dto';
import { CreateSugeridoOrdenDto } from './dto/create-sugerido-orden.dto';
import { SugeridoActionDto } from './dto/sugerido-action.dto';
import { SugeridosCalculoQueryDto } from './dto/sugeridos-calculo-query.dto';
import { SugeridosQueryDto } from './dto/sugeridos-query.dto';
import { UpdateSugeridoDetalleDto } from './dto/update-sugerido-detalle.dto';
import { SugeridosService } from './sugeridos.service';

@ApiTags('sugeridos')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, SugeridosAccessGuard)
@Controller('sugeridos')
export class SugeridosController {
  constructor(private readonly service: SugeridosService) {}

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead')
  @Get()
  findAll(@Query() query: SugeridosQueryDto, @CurrentUser() user: JwtPayload) {
    return this.service.findAll(query, user);
  }

  @SugeridoPermissions('DAT_JAA_SUG', 'canRead')
  @Get('calculo')
  calcular(
    @Query() query: SugeridosCalculoQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.calcular(query, user);
  }

  @SugeridoPermissions('sucursal-selector', 'canRead')
  @Get('catalogos/sucursales')
  sucursales(@CurrentUser() user: JwtPayload, @Query('ordenes') ordenes?: string) {
    return this.service.catalogSucursales(user, ordenes === '1');
  }

  @SugeridoPermissions('either', 'canRead')
  @Get('catalogos/proveedores')
  proveedores() {
    return this.service.catalogProveedores();
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead')
  @Get('catalogos/estatus')
  estatus() {
    return this.service.catalogEstatus();
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead')
  @Get('catalogos/articulos-proveedor')
  articulosProveedor(
    @Query('suc') suc: string,
    @Query('prov') prov: string,
    @Query('search') search: string,
    @Query('searchBy') searchBy: string,
    @Query('depa') depa: string,
    @Query('subd') subd: string,
    @Query('clas') clas: string,
    @Query('scla') scla: string,
    @Query('scla2') scla2: string,
    @Query('sph') sph: string,
    @Query('cyl') cyl: string,
    @Query('adic') adic: string,
    @Query('limit') limit: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.catalogArticulosProveedor(
      suc,
      prov,
      {
        search,
        searchBy,
        depa,
        subd,
        clas,
        scla,
        scla2,
        sph,
        cyl,
        adic,
        limit,
      },
      user,
    );
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canCreate')
  @Post()
  create(@Body() dto: CreateSugeridoOrdenDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead')
  @Get(':nped/entrega')
  delivery(@Param('nped') nped: string, @CurrentUser() user: JwtPayload) {
    return this.service.delivery(nped, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead')
  @Get(':nped')
  findOne(@Param('nped') nped: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(nped, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canCreate')
  @Post(':nped/detalle')
  addDetalle(
    @Param('nped') nped: string,
    @Body() dto: AddSugeridoDetalleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addDetalle(nped, dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Patch(':nped/detalle/:idped')
  updateDetalle(
    @Param('nped') nped: string,
    @Param('idped') idped: string,
    @Body() dto: UpdateSugeridoDetalleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateDetalle(nped, idped, dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canDelete')
  @Delete(':nped/detalle/:idped')
  removeDetalle(
    @Param('nped') nped: string,
    @Param('idped') idped: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeDetalle(nped, idped, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/enviar')
  enviar(@Param('nped') nped: string, @CurrentUser() user: JwtPayload) {
    return this.service.enviar(nped, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/autorizar')
  autorizar(@Param('nped') nped: string, @CurrentUser() user: JwtPayload) {
    return this.service.autorizar(nped, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/rechazar')
  rechazar(
    @Param('nped') nped: string,
    @Body() dto: SugeridoActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.rechazar(nped, dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/anular')
  anular(
    @Param('nped') nped: string,
    @Body() dto: SugeridoActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.anular(nped, dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/devolver-sucursal')
  devolverSucursal(
    @Param('nped') nped: string,
    @Body() dto: SugeridoActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.devolverSucursal(nped, dto, user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/recepcion-parcial')
  recepcionParcial(
    @Param('nped') nped: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.marcarRecepcion(nped, 'RECEPCION PARCIAL', user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/recepcion-total')
  recepcionTotal(@Param('nped') nped: string, @CurrentUser() user: JwtPayload) {
    return this.service.marcarRecepcion(nped, 'RECEPCION TOTAL', user);
  }

  @SugeridoPermissions('DAT_ORD_COMP', 'canRead', 'canUpdate')
  @Post(':nped/recepcion-diferencias')
  recepcionDiferencias(
    @Param('nped') nped: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.marcarRecepcion(
      nped,
      'RECEPCION CON DIFERENCIAS',
      user,
    );
  }
}
