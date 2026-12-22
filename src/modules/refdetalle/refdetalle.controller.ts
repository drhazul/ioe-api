import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RefDetalleService } from './refdetalle.service';
import { CreateRefDetalleDto } from './dto/create-refdetalle.dto';
import { UpdateRefDetalleDto } from './dto/update-refdetalle.dto';

@ApiTags('refdetalle')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('refdetalle')
export class RefDetalleController {
  constructor(private readonly service: RefDetalleService) {}

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.service.findAll(user);
  }

  @Get(':idref')
  findOne(@Param('idref') idref: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(idref, user);
  }

  @Post()
  create(@Body() dto: CreateRefDetalleDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Patch(':idref')
  update(@Param('idref') idref: string, @Body() dto: UpdateRefDetalleDto, @CurrentUser() user: JwtPayload) {
    return this.service.update(idref, dto, user);
  }

  @Delete(':idref')
  remove(@Param('idref') idref: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(idref, user);
  }
}
