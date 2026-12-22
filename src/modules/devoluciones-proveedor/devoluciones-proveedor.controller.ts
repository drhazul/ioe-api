import { DevolucionPermissions, DevolucionesProveedorAccessGuard } from './devoluciones-proveedor-access.guard';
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
  AddDevolucionProveedorDetalleDto,
  AddDevolucionProveedorEvidenceDto,
  ConsolidarDevolucionesProveedorDto,
  CreateDevolucionProveedorDto,
  DevolucionArticulosQueryDto,
  DevolucionProveedorActionDto,
  DevolucionesProveedorQueryDto,
  EnviarTransitoDevolucionProveedorDto,
  UpdateDevolucionProveedorDetalleDto,
  UpdateDevolucionProveedorDto,
} from './dto/devoluciones-proveedor.dto';
import { DevolucionesProveedorService } from './devoluciones-proveedor.service';

@ApiTags('devoluciones-proveedor')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, DevolucionesProveedorAccessGuard)
@Controller('devoluciones-proveedor')
export class DevolucionesProveedorController {
  constructor(private readonly service: DevolucionesProveedorService) {}

  @DevolucionPermissions('canRead')
  @Get() findAll(
    @Query() query: DevolucionesProveedorQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findAll(query, user);
  }
  @DevolucionPermissions('canRead')
  @Get('catalogos/tipos') tipos(@CurrentUser() user: JwtPayload) {
    return this.service.catalogTipos(user);
  }
  @DevolucionPermissions('canRead')
  @Get('catalogos/motivos') motivos(@CurrentUser() user: JwtPayload) {
    return this.service.catalogMotivos(user);
  }
  @DevolucionPermissions('canRead')
  @Get('catalogos/proveedores') proveedores(@CurrentUser() user: JwtPayload) {
    return this.service.catalogProveedores(user);
  }
  @DevolucionPermissions('canRead')
  @Get('catalogos/sucursales') sucursales(@CurrentUser() user: JwtPayload) {
    return this.service.catalogSucursales(user);
  }
  @DevolucionPermissions('canRead')
  @Get('catalogos/articulos') articulos(
    @Query() query: DevolucionArticulosQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.catalogArticulos(query, user);
  }
  @DevolucionPermissions('canRead')
  @Get('envios') envios(@CurrentUser() user: JwtPayload) {
    return this.service.listEnvios(user);
  }
  @DevolucionPermissions('canRead', 'canCreate', 'canUpdate')
  @Post('envios') consolidar(
    @Body() dto: ConsolidarDevolucionesProveedorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.consolidar(dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post('envios/:envio/salida') salida(
    @Param('envio') envio: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.salidaFisica(envio, user);
  }
  @DevolucionPermissions('canRead', 'canCreate')
  @Post() create(
    @Body() dto: CreateDevolucionProveedorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.create(dto, user);
  }
  @DevolucionPermissions('canRead')
  @Get(':doc') findOne(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findOne(doc, user);
  }
  @DevolucionPermissions('canRead')
  @Get(':doc/detalle/:idpd/evidencias') evidencias(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.listEvidencias(doc, idpd, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Patch(':doc') update(
    @Param('doc') doc: string,
    @Body() dto: UpdateDevolucionProveedorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(doc, dto, user);
  }
  @DevolucionPermissions('canRead', 'canCreate', 'canUpdate')
  @Post(':doc/evidencia') addEvidenciaDocumento(
    @Param('doc') doc: string,
    @Body() dto: AddDevolucionProveedorEvidenceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addEvidenciaDocumento(doc, dto, user);
  }
  @DevolucionPermissions('canRead')
  @Get(':doc/evidencias') evidenciasDocumento(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.listEvidenciasDocumento(doc, user);
  }
  @DevolucionPermissions('canRead', 'canCreate')
  @Post(':doc/detalle') addDetalle(
    @Param('doc') doc: string,
    @Body() dto: AddDevolucionProveedorDetalleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addDetalle(doc, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Patch(':doc/detalle/:idpd') updateDetalle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Body() dto: UpdateDevolucionProveedorDetalleDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateDetalle(doc, idpd, dto, user);
  }
  @DevolucionPermissions('canRead', 'canDelete')
  @Delete(':doc/detalle/:idpd') removeDetalle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeDetalle(doc, idpd, user);
  }
  @DevolucionPermissions('canRead', 'canCreate')
  @Post(':doc/detalle/:idpd/evidencia') addEvidencia(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Body() dto: AddDevolucionProveedorEvidenceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addEvidencia(doc, idpd, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Patch(':doc/detalle/:idpd/evidencias/:evidenceId') updateEvidencia(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Param('evidenceId') evidenceId: string,
    @Body() dto: AddDevolucionProveedorEvidenceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateEvidencia(doc, idpd, evidenceId, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/solicitar') solicitar(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.solicitar(doc, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/autorizar') autorizar(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.autorizar(doc, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/rechazar') rechazar(
    @Param('doc') doc: string,
    @Body() dto: DevolucionProveedorActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.rechazar(doc, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/cancelar') cancelar(
    @Param('doc') doc: string,
    @Body() dto: DevolucionProveedorActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.cancelar(doc, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/transito') transito(
    @Param('doc') doc: string,
    @Body() dto: EnviarTransitoDevolucionProveedorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.enviarTransito(doc, dto, user);
  }
  @DevolucionPermissions('canRead', 'canUpdate')
  @Post(':doc/recibir') recibir(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.recibir(doc, user);
  }
}
