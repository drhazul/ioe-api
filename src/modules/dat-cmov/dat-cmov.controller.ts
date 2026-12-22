import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { AccessService } from '../access/access.service';
import { getFrontBackendCandidates } from '../access/front-backend-catalog';
import { DatCmovService } from './dat-cmov.service';

@ApiTags('dat-cmov')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-cmov')
export class DatCmovController {
  constructor(
    private readonly service: DatCmovService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @UseGuards(ExplicitFrontTotalGuard)
  findAll() {
    return this.service.findAll();
  }

  @Get('consulta/:front')
  async findAllForFront(
    @Param('front') front: string,
    @CurrentUser() user: JwtPayload,
  ) {
    const frontCode = front.trim().toUpperCase();
    if (!getFrontBackendCandidates(frontCode).includes('dat-cmov')) {
      throw new ForbiddenException(
        'Front no autorizado para consultar clases de movimiento.',
      );
    }
    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      frontCode,
      'dat-cmov',
      true,
    );
    if (!permissions.canRead) {
      throw new ForbiddenException(
        'Sin permiso de lectura para clases de movimiento.',
      );
    }
    return this.service.findAll();
  }
}
