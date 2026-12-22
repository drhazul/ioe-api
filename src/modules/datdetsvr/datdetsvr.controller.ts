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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt.strategy';
import { DatDetSvrAccessGuard } from './datdetsvr-access.guard';
import { DatDetSvrService } from './datdetsvr.service';
import { CreateDatDetSvrDto } from './dto/create-datdetsvr.dto';
import { UpdateDatDetSvrDto } from './dto/update-datdetsvr.dto';

@ApiTags('datdetsvr')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, DatDetSvrAccessGuard)
@Controller('datdetsvr')
export class DatDetSvrController {
  constructor(private readonly service: DatDetSvrService) {}

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.service.findAll(user);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(Number(id), user);
  }

  @Post()
  create(@Body() dto: CreateDatDetSvrDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDatDetSvrDto, @CurrentUser() user: JwtPayload) {
    return this.service.update(Number(id), dto, user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(Number(id), user);
  }
}
