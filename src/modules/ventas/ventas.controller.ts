import {
  Body,
  Controller,
  Get,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { VentasResumenQueryDto } from './dto/ventas-resumen-query.dto';
import { VentasProyeccionQueryDto } from './dto/ventas-proyeccion-query.dto';
import { VentasProyeccionConfigDto } from './dto/ventas-proyeccion-config.dto';
import { VentasService } from './ventas.service';
import { VentasAccessGuard } from './ventas-access.guard';
import { VentasPdfService } from './ventas-pdf.service';
import { VentasExcelService } from './ventas-excel.service';

@ApiTags('ventas')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, VentasAccessGuard)
@Controller('ventas')
export class VentasController {
  constructor(
    private readonly service: VentasService,
    private readonly pdf: VentasPdfService,
    private readonly excel: VentasExcelService,
  ) {}

  @Get('export/pdf')
  async exportPdf(
    @Query('tipo') tipo: string,
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
  ) {
    const buffer = await this.pdf.generate(tipo, query, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ventas_${tipo || 'general'}.pdf"`,
    );
    res.send(buffer);
  }

  @Get('export/excel')
  async exportExcel(
    @Query('tipo') tipo: string,
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
  ) {
    const buffer = await this.excel.generate(tipo, query, user);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ventas_${tipo || 'general'}.xlsx"`,
    );
    res.send(buffer);
  }

  @Get('sucursales')
  getSucursales(@CurrentUser() user: JwtPayload) {
    return this.service.getAuthorizedBranches(user);
  }

  @Get('resumen')
  getResumen(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getResumen(query, user);
  }

  @Get('proyeccion')
  getProyeccion(
    @Query() query: VentasProyeccionQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getProyeccion(query, user);
  }

  @Put('proyeccion/configuracion')
  saveProyeccionConfig(
    @Body() dto: VentasProyeccionConfigDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.saveProyeccionConfig(dto, user);
  }

  @Get('proyeccion/export/pdf')
  async exportProyeccionPdf(
    @Query() query: VentasProyeccionQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
  ) {
    const buffer = await this.pdf.generateProyeccion(query, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="metas_proyeccion.pdf"',
    );
    res.send(buffer);
  }

  @Get('proyeccion/export/excel')
  async exportProyeccionExcel(
    @Query() query: VentasProyeccionQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res() res: Response,
  ) {
    const buffer = await this.excel.generateProyeccion(query, user);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="metas_proyeccion.xlsx"',
    );
    res.send(buffer);
  }

  @Get('clientes')
  getClientes(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getClientes(query, user);
  }

  @Get('riesgo-clientes')
  getRiesgoClientes(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getRiesgoClientes(query, user);
  }

  @Get('catalogos/clientes')
  searchClientes(
    @Query('q') q: string,
    @Query('suc') suc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.searchClientes(q, suc, user);
  }

  @Get('catalogos/productos')
  searchProductos(
    @Query('q') q: string,
    @Query('suc') suc: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.searchProductos(q, suc, user);
  }

  @Get('matriz-clientes')
  getMatrizClientes(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getMatrizClientes(query, user);
  }

  @Get('matriz-productos')
  getMatrizProductos(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getMatrizProductos(query, user);
  }

  @Get('rendimiento-productos')
  getRendimientoProductos(
    @Query() query: VentasResumenQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.getRendimientoProductos(query, user);
  }
}
