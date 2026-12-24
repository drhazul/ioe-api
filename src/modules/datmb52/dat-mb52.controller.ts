import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
import { MbBranchAccess } from '../access/mb-branch-access';
import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Datmb52Service } from './datmb52.service';
import { SearchDatMb52Dto } from './dto/search-datmb52.dto';

@ApiTags('dat-mb52')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-mb52')
export class DatMb52ResumenController {
  constructor(
    private readonly service: Datmb52Service,
    private readonly access: MbBranchAccess,
  ) {}

  @Get('sucursales')
  catalog(@CurrentUser() actor: JwtPayload) {
    return this.access.catalog(actor, 'datmb52');
  }

  @Post('resumen')
  resumen(
    @CurrentUser() actor: JwtPayload,
    @Body() dto: SearchDatMb52Dto,
    @Query('front') front?: string,
  ) {
    return this.service.resumen(dto, actor, front);
  }
}
