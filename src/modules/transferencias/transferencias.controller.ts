import { TransferOperation, TransferenciasAccessGuard } from './transferencias-access.guard';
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
import { AddTransferenciaEvidenceDto } from './dto/add-transferencia-evidence.dto';
import { AddTransferenciaDetailDto } from './dto/add-transferencia-detail.dto';
import { BulkAddTransferenciaDetailDto } from './dto/bulk-add-transferencia-detail.dto';
import { CreateTransferenciaDto } from './dto/create-transferencia.dto';
import { TransferenciaActionDto } from './dto/transferencia-action.dto';
import { TransferenciaArticulosQueryDto } from './dto/transferencia-articulos-query.dto';
import { TransferenciaQueryDto } from './dto/transferencia-query.dto';
import { UpdateTransferenciaDetailDto } from './dto/update-transferencia-detail.dto';
import { UpdateTransferenciaDto } from './dto/update-transferencia.dto';
import { TransferenciasService } from './transferencias.service';

@ApiTags('transferencias')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, TransferenciasAccessGuard)
@Controller('transferencias')
export class TransferenciasController {
  constructor(private readonly service: TransferenciasService) {}

  @TransferOperation('canRead')
  @Get()
  findAll(
    @Query() query: TransferenciaQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.findAll(query, user);
  }

  @TransferOperation('report')
  @Get('reportes')
  reportes(
    @Query() query: TransferenciaQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reportes(query, user);
  }

  @TransferOperation('report')
  @Get('reportes/:doc')
  reporteDetalle(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.reporteDetalle(doc, user);
  }

  @TransferOperation('branches')
  @Get('catalogos/sucursales')
  sucursales(@CurrentUser() user: JwtPayload, @Query('reportes') reportes?: string) {
    return this.service.catalogSucursales(user, reportes === '1');
  }

  @TransferOperation('canRead')
  @Get('catalogos/sucursales-origen')
  sucursalesOrigen(
    @CurrentUser() user: JwtPayload,
    @Query('destino') destino?: string,
  ) {
    return this.service.catalogSucursalesOrigen(user, destino);
  }

  @TransferOperation('canRead')
  @Get('catalogos/motivos')
  motivos() {
    return this.service.catalogMotivos();
  }

  @TransferOperation('canRead')
  @Get('catalogos/prioridades')
  prioridades() {
    return this.service.catalogPrioridades();
  }

  @TransferOperation('canRead')
  @Get('catalogos/estatus')
  estatus() {
    return this.service.catalogEstatus();
  }

  @TransferOperation('canRead')
  @Get('catalogos/articulos')
  articulos(
    @Query() query: TransferenciaArticulosQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.catalogArticulos(query, user);
  }

  @TransferOperation('canRead')
  @Get('notificaciones')
  notificaciones(@CurrentUser() user: JwtPayload) {
    return this.service.notificaciones(user);
  }

  @TransferOperation('canCreate')
  @Post()
  create(@Body() dto: CreateTransferenciaDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @TransferOperation('canRead')
  @Get(':doc')
  findOne(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(doc, user);
  }

  @TransferOperation('canUpdate')
  @Patch(':doc')
  update(
    @Param('doc') doc: string,
    @Body() dto: UpdateTransferenciaDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(doc, dto, user);
  }

  @TransferOperation('canRead')
  @Get(':doc/envio')
  envio(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.envio(doc, user);
  }

  @TransferOperation('canCreate')
  @Post(':doc/detalle/bulk')
  addDetalleBulk(
    @Param('doc') doc: string,
    @Body() dto: BulkAddTransferenciaDetailDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addDetalleBulk(doc, dto, user);
  }

  @TransferOperation('canCreate')
  @Post(':doc/detalle')
  addDetalle(
    @Param('doc') doc: string,
    @Body() dto: AddTransferenciaDetailDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addDetalle(doc, dto, user);
  }

  @TransferOperation('canUpdate')
  @Patch(':doc/detalle/:idpd')
  updateDetalle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Body() dto: UpdateTransferenciaDetailDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateDetalle(doc, idpd, dto, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/detalle/contabilizar-todo')
  contabilizarTodoDetalle(
    @Param('doc') doc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.contabilizarTodoDetalle(doc, user);
  }

  @TransferOperation('canDelete')
  @Delete(':doc/detalle/:idpd')
  removeDetalle(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeDetalle(doc, idpd, user);
  }

  @TransferOperation('canCreate')
  @Post(':doc/detalle/:idpd/evidencia')
  addEvidencia(
    @Param('doc') doc: string,
    @Param('idpd') idpd: string,
    @Body() dto: AddTransferenciaEvidenceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addEvidencia(doc, idpd, dto, user);
  }

  @TransferOperation('canCreate')
  @Post(':doc/evidencia')
  addDocumentoEvidencia(
    @Param('doc') doc: string,
    @Body() dto: AddTransferenciaEvidenceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.addDocumentoEvidencia(doc, dto, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/enviar')
  enviar(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.enviar(doc, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/liberar')
  liberar(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.liberar(doc, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/rechazar')
  rechazar(
    @Param('doc') doc: string,
    @Body() dto: TransferenciaActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.rechazar(doc, dto, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/preparar')
  preparar(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.preparar(doc, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/transito')
  transito(
    @Param('doc') doc: string,
    @Body() dto: TransferenciaActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.transito(doc, dto, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/recibir')
  recibir(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.recibir(doc, user);
  }

  @TransferOperation('canUpdate')
  @Post(':doc/contabilizar')
  contabilizar(@Param('doc') doc: string, @CurrentUser() user: JwtPayload) {
    return this.service.contabilizar(doc, user);
  }
}
