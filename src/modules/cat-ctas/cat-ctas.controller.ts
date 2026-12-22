import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';
import { CatCtasService } from './cat-ctas.service';
import { CreateCatCtaDto } from './dto/create-cat-cta.dto';
import { UpdateCatCtaDto } from './dto/update-cat-cta.dto';

@ApiTags('cat-ctas')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, ExplicitFrontTotalGuard)
@Controller('cat-ctas')
export class CatCtasController {
  constructor(private readonly service: CatCtasService) {}

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('suc') suc?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.findAll({ search, suc, page, limit });
  }

  @Get(':cta')
  findOne(@Param('cta') cta: string) {
    return this.service.findOne(cta);
  }

  @Post()
  create(@Body() dto: CreateCatCtaDto) {
    return this.service.create(dto);
  }

  @Put(':cta')
  update(
    @Param('cta') cta: string,
    @Body() dto: UpdateCatCtaDto,
  ) {
    return this.service.update(cta, dto);
  }

  @Delete(':cta')
  remove(@Param('cta') cta: string) {
    return this.service.remove(cta);
  }
}
