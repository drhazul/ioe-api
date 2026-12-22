import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
import { MbBranchAccess } from '../access/mb-branch-access';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Datmb51Service } from './datmb51.service';
import { SearchDatMb51Dto } from './dto/search-datmb51.dto';

@ApiTags('dat-mb51')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('dat-mb51')
export class DatMb51SearchController {
  constructor(private readonly service: Datmb51Service, private readonly access: MbBranchAccess) {}

  @Get('sucursales')
  catalog(@CurrentUser() actor: JwtPayload) {
    return this.access.catalog(actor, 'datmb51');
  }

  @Post('search')
  search(@CurrentUser() actor: JwtPayload, @Body() dto: SearchDatMb51Dto) {
    return this.service.search(dto, actor);
  }
}
