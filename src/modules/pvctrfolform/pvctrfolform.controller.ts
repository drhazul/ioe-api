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
import { PvCtrFolFormService } from './pvctrfolform.service';
import { CreatePvCtrFolFormDto } from './dto/create-pvctrfolform.dto';
import { UpdatePvCtrFolFormDto } from './dto/update-pvctrfolform.dto';

@ApiTags('pvctrfolform')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('pvctrfolform')
export class PvCtrFolFormController {
  constructor(private readonly service: PvCtrFolFormService) {}

  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.service.findAll(user);
  }

  @Get(':idf')
  findOne(@Param('idf') idf: string, @CurrentUser() user: JwtPayload) {
    return this.service.findOne(idf, user);
  }

  @Post()
  create(@Body() dto: CreatePvCtrFolFormDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Patch(':idf')
  update(
    @Param('idf') idf: string,
    @Body() dto: UpdatePvCtrFolFormDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(idf, dto, user);
  }

  @Delete(':idf')
  remove(@Param('idf') idf: string, @CurrentUser() user: JwtPayload) {
    return this.service.remove(idf, user);
  }
}
