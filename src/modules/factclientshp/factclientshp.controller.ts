import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { FactClientShpService } from './factclientshp.service';
import { CreateFactClientShpDto } from './dto/create-factclientshp.dto';
import { UpdateFactClientShpDto } from './dto/update-factclientshp.dto';

@ApiTags('factclientshp')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('factclientshp')
export class FactClientShpController {
  constructor(private readonly service: FactClientShpService) {}

  @Get()
  findAll(@Req() req: any, @Query('suc') suc?: string) {
    return this.service.findAll({ suc }, req.user, req.query?.vista);
  }

  @Get('sucursales-autorizadas')
  findAuthorizedSucs(@Req() req: any) {
    if (req.query?.detalle === '1') return this.service.branchCatalog(req.user, req.query?.vista);
    return this.service.findAuthorizedSucs(req.user, req.query?.vista);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.service.findOne(Number(id), req.user, req.query?.vista);
  }

  @Post()
  create(@Body() dto: CreateFactClientShpDto, @Req() req: any) {
    return this.service.create(dto, req.user, req.query?.vista);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateFactClientShpDto,
    @Req() req: any,
  ) {
    return this.service.update(Number(id), dto, req.user, req.query?.vista);
  }
}
