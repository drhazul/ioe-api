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
import { PvCtrOrdsDetService } from './pvctrordsdet.service';
import { CreatePvCtrOrdsDetDto } from './dto/create-pvctrordsdet.dto';
import { UpdatePvCtrOrdsDetDto } from './dto/update-pvctrordsdet.dto';

@ApiTags('pvctrordsdet')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('pvctrordsdet')
export class PvCtrOrdsDetController {
  constructor(private readonly service: PvCtrOrdsDetService) {}

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.service.findAll(user);
  }

  @Get(':iordp')
  findOne(@Param('iordp') iordp: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(iordp, user);
  }

  @Post()
  create(@Body() dto: CreatePvCtrOrdsDetDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Patch(':iordp')
  update(
    @Param('iordp') iordp: string,
    @Body() dto: UpdatePvCtrOrdsDetDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(iordp, dto, user);
  }

  @Delete(':iordp')
  remove(@Param('iordp') iordp: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(iordp, user);
  }
}
