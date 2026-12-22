import { Body, Controller, Get, Logger, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { AdminService } from './admin.service';
import { SetFrontGroupsDto } from './dto/set-front-groups.dto';

@ApiTags('admin')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('admin')
export class AdminController {
  private readonly legacyReaderLogger = new Logger('LegacyPermissionsReader');
  constructor(private readonly service: AdminService) {}

  // FRONT
  @Get('roles/:id/front-groups')
  getFront(@Param('id') id: string) {
    return this.service.getFrontGroups(Number(id));
  }

  @Post('roles/:id/front-groups')
  setFront(@Param('id') id: string, @Body() dto: SetFrontGroupsDto) {
    return this.service.setFrontGroups(Number(id), dto);
  }

  // BACKEND
  @ApiOperation({
    deprecated: true,
    summary: 'Permisos históricos por rol para conciliación',
    description: 'Para autorizar operaciones usar GET /access/me/permisos-crud con front y backend. Esta consulta omite las asignaciones personales de grupos Front.',
  })
  @Get('roles/:id/backend-perms')
  getBackend(@Param('id') id: string) {
    this.legacyReaderLogger.log('GET /admin/roles/:id/backend-perms');
    return this.service.getBackendPerms(Number(id));
  }

  // CATALOGS (para UI)
  @Get('catalog/backend')
  getCatalogBackend() {
    return this.service.getCatalogBackend();
  }

  @Get('catalog/front')
  getCatalogFront() {
    return this.service.getCatalogFront();
  }
}
