import { Controller, ForbiddenException, Get, Logger, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MeService } from './me.service';

@ApiTags('me')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('me')
export class MeController {
  private readonly legacyReaderLogger = new Logger('LegacyPermissionsReader');
  constructor(private readonly service: MeService) {}

  @Get('profile')
  getProfile(@CurrentUser() user: any) {
    return this.service.getProfile(Number(user.sub));
  }

  @Get('front-menu')
  getFrontMenu(@CurrentUser() user: any) {
    return this.service.getFrontMenu(Number(user.sub), this.roleId(user));
  }

  @Get('datmodulos')
  getDatmodulos(@CurrentUser() user: any) {
    return this.service.getRoleDatmodulos(
      Number(user.sub),
      this.roleId(user),
    );
  }

  @ApiOperation({
    deprecated: true,
    summary: 'Permisos históricos por rol para conciliación',
    description: 'Para autorizar operaciones usar GET /access/me/permisos-crud con front y backend. Esta consulta omite las asignaciones personales de grupos Front.',
  })
  @Get('backend-perms')
  getBackendPerms(@CurrentUser() user: any) {
    this.legacyReaderLogger.log('GET /me/backend-perms');
    return this.service.getBackendPerms(this.roleId(user));
  }

  private roleId(user: any): number {
    const raw = user?.roleId;
    const value = Number(raw);
    if (raw == null || String(raw).trim() === '' || !Number.isInteger(value)) {
      throw new ForbiddenException('Rol de usuario inválido');
    }
    return value;
  }
}
