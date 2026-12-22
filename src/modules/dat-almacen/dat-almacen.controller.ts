import { Controller, ForbiddenException, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
import { MbBranchAccess } from '../access/mb-branch-access';
import { DatAlmacenService } from './dat-almacen.service';

@ApiTags('dat-almacen')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-almacen')
export class DatAlmacenController {
  constructor(
    private readonly service: DatAlmacenService,
    private readonly access: MbBranchAccess,
  ) {}

  @Get()
  @UseGuards(ExplicitFrontTotalGuard)
  findAll() {
    return this.service.findAll();
  }

  @Get('consulta/:front')
  async findAllForFront(@Param('front') front: string, @CurrentUser() user: JwtPayload) {
    const backend = this.backendForFront(front);
    await this.access.resolve(user, backend);
    return this.service.findAll();
  }

  private backendForFront(front: string): 'datmb51' | 'datmb52' {
    const code = front.trim().toUpperCase();
    if (code === 'DAT_JAA_MB51') return 'datmb51';
    if (code === 'DAT_JAA_MB52') return 'datmb52';
    throw new ForbiddenException('Front no autorizado para consultar almacenes.');
  }
}
