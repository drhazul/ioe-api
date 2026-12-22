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
import { DatContCtrlAccessGuard } from './datcontctrl-access.guard';
import { DatContCtrlService } from './datcontctrl.service';
import { CreateDatContCtrlDto } from './dto/create-datcontctrl.dto';
import { UpdateDatContCtrlDto } from './dto/update-datcontctrl.dto';

@ApiTags('datcontctrl')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, DatContCtrlAccessGuard)
@Controller('datcontctrl')
export class DatContCtrlController {
  constructor(private readonly service: DatContCtrlService) {}

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.service.findAll(user);
  }

  @Get(':tokenreg')
  findOne(@Param('tokenreg') tokenreg: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(tokenreg, user);
  }

  @Post()
  create(@Body() dto: CreateDatContCtrlDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Patch(':tokenreg')
  update(
    @Param('tokenreg') tokenreg: string,
    @Body() dto: UpdateDatContCtrlDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(tokenreg, dto, user);
  }

  @Delete(':tokenreg')
  remove(@Param('tokenreg') tokenreg: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(tokenreg, user);
  }
}
