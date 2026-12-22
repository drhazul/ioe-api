import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Logger,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccessService } from './access.service';
import { CreateModuloDto } from './dto/create-modulo.dto';
import { UpdateModuloDto } from './dto/update-modulo.dto';
import { CreateGrupModuloDto } from './dto/create-grup-modulo.dto';
import { UpdateGrupModuloDto } from './dto/update-grup-modulo.dto';
import { AssignModulesToGroupDto } from './dto/assign-modules-to-group.dto';
import { CreateModFrontDto } from './dto/create-mod-front.dto';
import { UpdateModFrontDto } from './dto/update-mod-front.dto';
import { CreateGrupmodFrontDto } from './dto/create-grupmod-front.dto';
import { UpdateGrupmodFrontDto } from './dto/update-grupmod-front.dto';
import { AssignFrontModulesToGroupDto } from './dto/assign-front-modules-to-group.dto';
import { AssignFrontGroupToRoleDto } from './dto/assign-front-group-to-role.dto';
import { AssignFrontGroupToUserDto } from './dto/assign-front-group-to-user.dto';
import { SetFrontCrudPermissionsDto, SetSingleFrontCrudDto } from './dto/front-crud-permissions.dto';
import {
  isAdminIdentity,
  parseIdentityNumber,
} from '../../common/security/admin-identity';

@ApiTags('access')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('access')
export class AccessController {
  constructor(private readonly service: AccessService) {}

  private ok<T>(data: T, message = 'ok') {
    return { ok: true, data, message };
  }

  private includeInactives(value?: string) {
    return value === '1' || value?.toLowerCase() === 'true';
  }

  // -------- BACKEND MODULOS --------
  @Get('modulos')
  @UseGuards(ExplicitFrontTotalGuard)
  async listModulos(@Query('includeInactives') includeInactives?: string) {
    const rows = await this.service.listModulos(
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('modulos')
  @UseGuards(AdminOnlyGuard)
  async createModulo(@Body() dto: CreateModuloDto) {
    const row = await this.service.createModulo(dto);
    return this.ok(row, 'created');
  }

  @Put('modulos/:id')
  @UseGuards(AdminOnlyGuard)
  async updateModulo(@Param('id') id: string, @Body() dto: UpdateModuloDto) {
    const row = await this.service.updateModulo(Number(id), dto);
    return this.ok(row, 'updated');
  }

  @Delete('modulos/:id')
  @UseGuards(AdminOnlyGuard)
  async deleteModulo(@Param('id') id: string) {
    const res = await this.service.deleteModulo(Number(id));
    return this.ok(res, 'deleted');
  }

  // -------- BACKEND GRUPOS --------
  @Get('grupos-modulo')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGruposModulo(@Query('includeInactives') includeInactives?: string) {
    const rows = await this.service.listGruposModulo(
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('grupos-modulo')
  @UseGuards(AdminOnlyGuard)
  async createGrupoModulo(@Body() dto: CreateGrupModuloDto) {
    const row = await this.service.createGrupoModulo(dto);
    return this.ok(row, 'created');
  }

  @Put('grupos-modulo/:id')
  @UseGuards(AdminOnlyGuard)
  async updateGrupoModulo(
    @Param('id') id: string,
    @Body() dto: UpdateGrupModuloDto,
  ) {
    const row = await this.service.updateGrupoModulo(Number(id), dto);
    return this.ok(row, 'updated');
  }

  @Delete('grupos-modulo/:id')
  @UseGuards(AdminOnlyGuard)
  async deleteGrupoModulo(@Param('id') id: string) {
    const res = await this.service.deleteGrupoModulo(Number(id));
    return this.ok(res, 'deleted');
  }

  // -------- BACKEND RELACIONES --------
  @Get('grupos-modulo/:id/modulos')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGrupoModulos(@Param('id') id: string) {
    const rows = await this.service.getGrupoModulos(Number(id));
    return this.ok(rows);
  }

  @Post('grupos-modulo/:id/modulos')
  @UseGuards(AdminOnlyGuard)
  async setGrupoModulos(
    @Param('id') id: string,
    @Body() dto: AssignModulesToGroupDto,
  ) {
    const res = await this.service.setGrupoModulos(Number(id), dto);
    return this.ok(res, 'updated');
  }

  @Delete('grupos-modulo/:id/modulos/:idModulo')
  @UseGuards(AdminOnlyGuard)
  async deleteGrupoModuloRel(
    @Param('id') id: string,
    @Param('idModulo') idModulo: string,
  ) {
    const res = await this.service.deleteGrupoModuloRel(
      Number(id),
      Number(idModulo),
    );
    return this.ok(res, 'deleted');
  }

  // -------- ROLES --------
  @Get('roles')
  @UseGuards(ExplicitFrontTotalGuard)
  async listRoles(@Query('includeInactives') includeInactives?: string) {
    const rows = await this.service.listRoles(
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  // -------- BACKEND PERMS --------
  @ApiOperation({
    deprecated: true,
    summary: 'Permisos históricos por rol para conciliación',
    description: 'Para autorizar operaciones usar GET /access/me/permisos-crud con front y backend. Esta consulta omite las asignaciones personales de grupos Front.',
  })
  @Get('roles/:id/permisos-backend')
  @UseGuards(AdminOnlyGuard)
  async getBackendPerms(
    @Param('id') id: string,
    @Query('includeInactives') includeInactives?: string,
  ) {
    Logger.log('GET /access/roles/:id/permisos-backend', 'LegacyPermissionsReader');
    const rows = await this.service.getBackendPerms(
      Number(id),
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  // -------- FRONT MODULOS --------
  @Get('mod-front')
  @UseGuards(ExplicitFrontTotalGuard)
  async listModFront(@Query('includeInactives') includeInactives?: string) {
    const rows = await this.service.listModFront(
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('mod-front')
  @UseGuards(AdminOnlyGuard)
  async createModFront(@Body() dto: CreateModFrontDto) {
    const row = await this.service.createModFront(dto);
    return this.ok(row, 'created');
  }

  @Put('mod-front/:id')
  @UseGuards(AdminOnlyGuard)
  async updateModFront(
    @Param('id') id: string,
    @Body() dto: UpdateModFrontDto,
  ) {
    const row = await this.service.updateModFront(Number(id), dto);
    return this.ok(row, 'updated');
  }

  @Delete('mod-front/:id')
  @UseGuards(AdminOnlyGuard)
  async deleteModFront(@Param('id') id: string) {
    const res = await this.service.deleteModFront(Number(id));
    return this.ok(res, 'deleted');
  }

  // -------- FRONT GRUPOS --------
  @Get('grupos-front')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGruposFront(@Query('includeInactives') includeInactives?: string) {
    const rows = await this.service.listGruposFront(
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('grupos-front')
  @UseGuards(AdminOnlyGuard)
  async createGrupoFront(@Body() dto: CreateGrupmodFrontDto) {
    const row = await this.service.createGrupoFront(dto);
    return this.ok(row, 'created');
  }

  @Put('grupos-front/:id')
  @UseGuards(AdminOnlyGuard)
  async updateGrupoFront(
    @Param('id') id: string,
    @Body() dto: UpdateGrupmodFrontDto,
  ) {
    const row = await this.service.updateGrupoFront(Number(id), dto);
    return this.ok(row, 'updated');
  }

  @Delete('grupos-front/:id')
  @UseGuards(AdminOnlyGuard)
  async deleteGrupoFront(@Param('id') id: string) {
    const res = await this.service.deleteGrupoFront(Number(id));
    return this.ok(res, 'deleted');
  }

  // -------- FRONT RELACIONES --------
  @Get('grupos-front/:id/mods')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGrupoFrontMods(@Param('id') id: string) {
    const rows = await this.service.getGrupoFrontMods(Number(id));
    return this.ok(rows);
  }

  @Post('grupos-front/:id/mods')
  @UseGuards(AdminOnlyGuard)
  async setGrupoFrontMods(
    @Param('id') id: string,
    @Body() dto: AssignFrontModulesToGroupDto,
  ) {
    const res = await this.service.setGrupoFrontMods(Number(id), dto);
    return this.ok(res, 'updated');
  }

  @Get('grupos-front/:id/permisos-crud')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGrupoFrontCrudPermissions(@Param('id') id: string) {
    const rows = await this.service.getGrupoFrontCrudPermissions(Number(id));
    return this.ok(rows);
  }

  @Get('grupos-front/:id/permisos-crud-resumen')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGrupoFrontCrudSummary(@Param('id') id: string) {
    return this.ok(await this.service.getGrupoFrontCrudSummary(Number(id)));
  }

  @Get('grupos-front/:id/relaciones-crud-candidatas')
  @UseGuards(ExplicitFrontTotalGuard)
  async listGrupoFrontBackendCandidates(@Param('id') id: string) {
    return this.ok(await this.service.getGrupoFrontBackendCandidates(Number(id)));
  }

  @Put('grupos-front/:id/permisos-crud-front')
  @UseGuards(AdminOnlyGuard)
  async setSingleFrontCrudPermissions(@Param('id') id: string, @Body() dto: SetSingleFrontCrudDto) {
    return this.ok(await this.service.setSingleFrontCrudPermissions(Number(id), dto), 'updated');
  }

  @Put('grupos-front/:id/permisos-crud')
  @UseGuards(AdminOnlyGuard)
  async setGrupoFrontCrudPermissions(
    @Param('id') id: string,
    @Body() dto: SetFrontCrudPermissionsDto,
  ) {
    const rows = await this.service.setLegacyFrontCrudPermissions(
      Number(id),
      dto,
    );
    return this.ok(rows, 'updated');
  }

  // -------- FRONT ENROLAMIENTOS --------
  @Get('roles/:id/enrolamientos-front')
  @UseGuards(ExplicitFrontTotalGuard)
  async getFrontEnrollments(
    @Param('id') id: string,
    @Query('includeInactives') includeInactives?: string,
  ) {
    const rows = await this.service.getFrontEnrollments(
      Number(id),
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('roles/:id/enrolamientos-front')
  @UseGuards(AdminOnlyGuard)
  async setFrontEnrollment(
    @Param('id') id: string,
    @Body() dto: AssignFrontGroupToRoleDto,
  ) {
    const row = await this.service.setFrontEnrollment(Number(id), dto);
    return this.ok(row, 'updated');
  }

  // -------- FRONT ENROLAMIENTOS USUARIO --------
  @Get('users')
  @UseGuards(ExplicitFrontTotalGuard)
  async listUsers(
    @Query('includeInactives') includeInactives?: string,
    @Query('suc') suc?: string,
    @Query('idDepto') idDepto?: string,
  ) {
    const rows = await this.service.listUsers(
      this.includeInactives(includeInactives),
      (suc ?? '').trim() || undefined,
      idDepto == null || idDepto.trim().length === 0
        ? undefined
        : Number(idDepto),
    );
    return this.ok(rows);
  }

  @Get('users/:id/enrolamientos-front')
  @UseGuards(ExplicitFrontTotalGuard)
  async getFrontUserEnrollments(
    @Param('id') id: string,
    @Query('includeInactives') includeInactives?: string,
  ) {
    const rows = await this.service.getFrontUserEnrollments(
      Number(id),
      this.includeInactives(includeInactives),
    );
    return this.ok(rows);
  }

  @Post('users/:id/enrolamientos-front')
  @UseGuards(AdminOnlyGuard)
  async setFrontUserEnrollment(
    @Param('id') id: string,
    @Body() dto: AssignFrontGroupToUserDto,
  ) {
    const row = await this.service.setFrontUserEnrollment(Number(id), dto);
    return this.ok(row, 'updated');
  }

  // -------- FRONT MENU (ME) --------
  @Get('me/front-menu')
  async getFrontMenu(@CurrentUser() user: any) {
    const roleId = parseIdentityNumber(user?.roleId);
    const userId = parseIdentityNumber(user?.sub);

    if (!Number.isInteger(roleId) || roleId < 0) {
      throw new ForbiddenException('Rol de usuario inválido');
    }
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ForbiddenException('Identidad de usuario inválida');
    }
    const rows = await this.service.getFrontMenu(
      userId,
      roleId,
    );
    return {
      ...this.ok(rows),
      isAdmin: isAdminIdentity({ roleId }),
    };
  }

  @Get('me/permisos-crud')
  async getMyCrudPermissions(
    @CurrentUser() user: any,
    @Query('front') frontCode?: string,
    @Query('backend') backendCode?: string,
  ) {
    const normalizeCode = (value: unknown, field: string) => {
      if (typeof value !== 'string') {
        throw new BadRequestException(`${field} es obligatorio`);
      }
      const normalized = value.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{1,80}$/.test(normalized)) {
        throw new BadRequestException(`${field} inválido`);
      }
      return normalized;
    };
    const frontModuleCode = normalizeCode(frontCode, 'front');
    const backendModuleCode = normalizeCode(backendCode, 'backend');
    const userId = parseIdentityNumber(user?.sub);
    const roleId = parseIdentityNumber(user?.roleId);
    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(roleId) || roleId < 0) {
      throw new ForbiddenException('Identidad de usuario inválida');
    }
    const [permissions, accesoTotal] = await Promise.all([
      this.service.getEffectiveCrudPermissions(
        user,
        frontModuleCode,
        backendModuleCode,
        true,
      ),
      this.service.hasExplicitFrontTotal(userId, roleId),
    ]);
    return this.ok({ ...permissions, accesoTotal });
  }
}
