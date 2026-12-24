import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DatArtService } from './datart.service';
import { CreateDatArtDto } from './dto/create-datart.dto';
import { UpdateDatArtDto } from './dto/update-datart.dto';
import type { JwtPayload } from '../auth/jwt.strategy';
import { DatArtAccess } from './datart-access';

@ApiTags('datart')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('datart')
export class DatArtController {
  constructor(private readonly service: DatArtService, private readonly access: DatArtAccess) {}

  @Get('gestion')
  async findCatalog(@Query() query: Parameters<DatArtService['findAll']>[0], @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolve(user, 'canRead');
    return this.service.findAll(query, scope);
  }

  @Get('consulta/:front')
  async findForConsumer(@Param('front') front: string, @Query() query: Parameters<DatArtService['findAll']>[0], @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolveForFront(user, front, 'canRead');
    return this.service.findAll(query, scope);
  }

  @Get('consulta/:front/captura-upc')
  async findQuickUpc(@Param('front') front: string, @Query('suc') suc: string, @Query('upc') upc: string, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolveForFront(user, front, 'canRead');
    this.access.assertBranch(scope, suc);
    return this.service.findQuickUpc(suc, upc);
  }

  @Get('consulta/:front/:suc/:art/:upc')
  async findConsumerOne(@Param('front') front: string, @Param('suc') suc: string, @Param('art') art: string, @Param('upc') upc: string, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolveForFront(user, front, 'canRead');
    this.access.assertBranch(scope, suc);
    return this.service.findOne(suc, art, upc);
  }

  @Get('gestion/:suc/:art/:upc')
  async findCatalogOne(@Param('suc') suc: string, @Param('art') art: string, @Param('upc') upc: string, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolve(user, 'canRead');
    this.access.assertBranch(scope, suc);
    return this.service.findOne(suc, art, upc);
  }

  @Get()
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query('suc') suc?: string,
    @Query('sucExact') sucExact?: string,
    @Query('art') art?: string,
    @Query('upc') upc?: string,
    @Query('des') des?: string,
    @Query('tipo') tipo?: string,
    @Query('modelo') modelo?: string,
    @Query('depa') depa?: string,
    @Query('subd') subd?: string,
    @Query('clas') clas?: string,
    @Query('scla') scla?: string,
    @Query('scla2') scla2?: string,
    @Query('sph') sph?: string,
    @Query('cyl') cyl?: string,
    @Query('adic') adic?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('withTotal') withTotal?: string,
    @Query('view') view?: string,
    @Query('loteId') loteId?: string,
    @Query('bloqNe') bloqNe?: string,
    @Query('front') readFront?: string,
  ) {
    const scope = await this.access.resolveForFront(user, readFront?.trim() || 'DAT_JAA_CAT', 'canRead');
    return this.service.findAll({
      suc,
      sucExact,
      art,
      upc,
      des,
      tipo,
      modelo,
      depa,
      subd,
      clas,
      scla,
      scla2,
      sph,
      cyl,
      adic,
      page,
      limit,
      withTotal,
      view,
      loteId,
      bloqNe,
    }, scope);
  }

  @Get(':suc/:art/:upc')
  async findOne(
    @Param('suc') suc: string,
    @Param('art') art: string,
    @Param('upc') upc: string,
    @Query('front') readFront: string | undefined,
    @CurrentUser() user: JwtPayload,
  ) {
    const scope = await this.access.resolveForFront(user, readFront?.trim() || 'DAT_JAA_CAT', 'canRead');
    this.access.assertBranch(scope, suc);
    return this.service.findOne(suc, art, upc);
  }

  @Post()
  async create(
    @Body() dto: CreateDatArtDto,
    @CurrentUser() user: JwtPayload,
    @Query('front') front?: string,
  ) {
    const scope = await this.access.resolveForFront(
      user,
      front?.trim() || 'DAT_JAA_CAT',
      'canCreate',
    );
    this.access.assertBranch(scope, dto.SUC);
    return this.service.create(dto);
  }

  @Patch(':suc/:art/:upc')
  async update(
    @Param('suc') suc: string,
    @Param('art') art: string,
    @Param('upc') upc: string,
    @Body() dto: UpdateDatArtDto,
    @CurrentUser() user: JwtPayload,
    @Query('front') front?: string,
  ) {
    const scope = await this.access.resolveForFront(
      user,
      front?.trim() || 'DAT_JAA_CAT',
      'canUpdate',
    );
    this.access.assertBranch(scope, suc);
    return this.service.update(suc, art, upc, dto);
  }

  @Delete(':suc/:art/:upc')
  async remove(
    @Param('suc') suc: string,
    @Param('art') art: string,
    @Param('upc') upc: string,
    @CurrentUser() user: JwtPayload,
    @Query('front') front?: string,
  ) {
    const scope = await this.access.resolveForFront(
      user,
      front?.trim() || 'DAT_JAA_CAT',
      'canDelete',
    );
    this.access.assertBranch(scope, suc);
    return this.service.remove(suc, art, upc);
  }

  @Post('massive-preview')
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 },
  }))
  async massivePreview(
    @UploadedFile() file: any,
    @CurrentUser() user: JwtPayload,
    @Query('front') front?: string,
  ) {
    const context = front?.trim() || 'DAT_JAA_CAT';
    const readScope = await this.access.resolveForFront(user, context, 'canRead');
    const updateScope = await this.access.resolveForFront(user, context, 'canUpdate');
    return this.service.massivePreview(file, readScope, updateScope);
  }

  @Post('massive-upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024 },
    }),
  )
  async massiveUpload(
    @UploadedFile() file: any,
    @CurrentUser() user: JwtPayload,
    @Query('front') front?: string,
  ) {
    const scope = await this.access.resolveForFront(
      user,
      front?.trim() || 'DAT_JAA_CAT',
      'canUpdate',
    );
    return this.service.massiveUpload(file, user, scope);
  }
}
