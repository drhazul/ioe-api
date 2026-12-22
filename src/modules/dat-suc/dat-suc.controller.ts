import { AccessService } from '../access/access.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatSucService } from './dat-suc.service';
import { CreateDatSucDto } from './dto/create-dat-suc.dto';
import { UpdateDatSucDto } from './dto/update-dat-suc.dto';
import { UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DatSucCrudGuard } from './dat-suc-crud.guard';
import { getFrontBackendCandidates } from '../access/front-backend-catalog';

@ApiTags('dat-suc')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-suc')
export class DatSucController {
  constructor(private readonly service: DatSucService, private readonly access: AccessService) {}

  @Get('consulta/:front')
  async findForFront(
    @CurrentUser() user: JwtPayload,
    @Param('front') front: string,
    @Query('suc') suc?: string,
    @Query('desc') desc?: string,
  ) {
    const frontCode = front.trim().toUpperCase();
    const backends = getFrontBackendCandidates(frontCode);
    if (!backends.length) {
      throw new ForbiddenException('Front sin módulo Backend autorizado.');
    }
    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      frontCode,
      backends[0],
      true,
    );
    if (!permissions.canRead) {
      throw new ForbiddenException('Sin permiso de lectura para consultar sucursales.');
    }

    const scope = await this.access.getUserBranchScope(user, frontCode);
    const rows = await this.service.findAll({ suc, desc });
    if (scope.accesoTotal) return this.toSelectorRows(rows);

    const assigned = scope.sucursales.length ? scope.sucursales : [user.suc ?? ''];
    const allowed = new Set(
      assigned
        .map((branch) => branch.trim().toUpperCase())
        .filter((branch) => branch && branch !== '000' && !branch.includes(',')),
    );
    if (!allowed.size) {
      throw new ForbiddenException('Usuario sin sucursales autorizadas para el Front.');
    }
    return this.toSelectorRows(rows.filter((row) => allowed.has(String(row.SUC ?? '').trim().toUpperCase())));
  }

  @Get()
  @UseGuards(DatSucCrudGuard)
  findAll(@Query('suc') suc?: string, @Query('desc') desc?: string) {
    return this.service.findAll({ suc, desc });
  }

  @UseGuards(DatSucCrudGuard)
  @Get(':suc')
  findOne(@Param('suc') suc: string) {
    return this.service.findOne(suc);
  }

  @Post()
  @UseGuards(DatSucCrudGuard)
  create(@Body() dto: CreateDatSucDto) {
    return this.service.create(dto);
  }

  @Patch(':suc')
  @UseGuards(DatSucCrudGuard)
  update(@Param('suc') suc: string, @Body() dto: UpdateDatSucDto) {
    return this.service.update(suc, dto);
  }

  @Delete(':suc')
  @UseGuards(DatSucCrudGuard)
  remove(@Param('suc') suc: string) {
    return this.service.remove(suc);
  }

  private toSelectorRows(rows: any[]) {
    return rows.map(({ SUC, DESC, ENCAR, ZONA, RFC, IVA_INTEGRADO }) => ({
      SUC,
      DESC,
      ENCAR,
      ZONA,
      RFC,
      IVA_INTEGRADO,
    }));
  }
}
