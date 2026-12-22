import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
import { AccessService } from '../access/access.service';
import { DatFormService } from './dat-form.service';
import { DatFormAdminGuard } from './dat-form-admin.guard';
import { CreateDatFormDto } from './dto/create-dat-form.dto';
import { UpdateDatFormDto } from './dto/update-dat-form.dto';
import { UpdateDatFormEstadoDto } from './dto/update-dat-form-estado.dto';

@ApiTags('dat-form')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-form')
export class DatFormController {
  constructor(
    private readonly service: DatFormService,
    private readonly access: AccessService,
  ) {}

  @UseGuards(DatFormAdminGuard)
  @Get()
  findAll(
    @Query('includeInactive') includeInactive?: string,
    @Query('form') form?: string,
    @Query('nom') nom?: string,
    @Query('estado') estado?: string,
  ) {
    return this.service.findAll({ includeInactive, form, nom, estado });
  }

  @Get('consulta/:front')
  async findAllForFront(
    @Param('front') frontRaw: string,
    @CurrentUser() user: JwtPayload,
    @Query('includeInactive') includeInactive?: string,
    @Query('form') form?: string,
    @Query('nom') nom?: string,
    @Query('estado') estado?: string,
  ) {
    const front = frontRaw.trim().toUpperCase();
    if (front !== 'PV_CAJAS') {
      throw new ForbiddenException(
        'Front no autorizado para consultar formas de pago.',
      );
    }

    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      front,
      'dat-form',
      true,
    );
    if (!permissions.canRead) {
      throw new ForbiddenException(
        'Sin permiso para consultar formas de pago.',
      );
    }

    return this.service.findAll({ includeInactive, form, nom, estado });
  }

  @UseGuards(DatFormAdminGuard)
  @Get('admin')
  findAllAdmin(@Query('includeInactive') includeInactive?: string, @Query('form') form?: string, @Query('nom') nom?: string, @Query('estado') estado?: string) {
    return this.service.findAll({ includeInactive, form, nom, estado });
  }

  @UseGuards(DatFormAdminGuard)
  @Get('admin/:idform')
  findOneAdmin(@Param('idform') idform: string) { return this.service.findOne(idform); }

  @UseGuards(DatFormAdminGuard)
  @Post('admin')
  createAdmin(@Body() dto: CreateDatFormDto) { return this.service.create(dto); }

  @UseGuards(DatFormAdminGuard)
  @Patch('admin/:idform')
  updateAdmin(@Param('idform') idform: string, @Body() dto: UpdateDatFormDto) { return this.service.update(idform, dto); }

  @UseGuards(DatFormAdminGuard)
  @Patch('admin/:idform/estado')
  updateEstadoAdmin(@Param('idform') idform: string, @Body() dto: UpdateDatFormEstadoDto) { return this.service.updateEstado(idform, dto.estado); }

  @UseGuards(DatFormAdminGuard)
  @Delete('admin/:idform')
  removeAdmin(@Param('idform') idform: string) { return this.service.remove(idform); }

  @UseGuards(DatFormAdminGuard)
  @Get(':idform')
  findOne(@Param('idform') idform: string) {
    return this.service.findOne(idform);
  }

  @UseGuards(DatFormAdminGuard)
  @Post()
  create(@Body() dto: CreateDatFormDto) {
    return this.service.create(dto);
  }

  @UseGuards(DatFormAdminGuard)
  @Patch(':idform')
  update(@Param('idform') idform: string, @Body() dto: UpdateDatFormDto) {
    return this.service.update(idform, dto);
  }

  @UseGuards(DatFormAdminGuard)
  @Patch(':idform/estado')
  updateEstado(
    @Param('idform') idform: string,
    @Body() dto: UpdateDatFormEstadoDto,
  ) {
    return this.service.updateEstado(idform, dto.estado);
  }

  @UseGuards(DatFormAdminGuard)
  @Delete(':idform')
  remove(@Param('idform') idform: string) {
    return this.service.remove(idform);
  }
}
