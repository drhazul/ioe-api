import {
  Body,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { AltaMasivaService } from './alta-masiva.service';
import { AltaMasivaBatchDto } from './dto/alta-masiva-batch.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/jwt.strategy';
import { DatArtAccess } from '../../datart/datart-access';

@ApiTags('articulos-alta-masiva')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('articulos/alta-masiva')
export class AltaMasivaController {
  constructor(private readonly service: AltaMasivaService, private readonly access: DatArtAccess) {}

  @Post('upload')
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
  async upload(@UploadedFile() file: any, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolve(user, 'canCreate');
    return this.service.upload(file, scope);
  }

  @Post('preview')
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
  async preview(@UploadedFile() file: any, @CurrentUser() user: JwtPayload) {
    await this.access.resolve(user, 'canRead');
    return this.service.preview(file);
  }

  @Post('validate')
  async validate(@Body() dto: AltaMasivaBatchDto, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolve(user, 'canCreate');
    return this.service.validate(dto.batchId, scope);
  }

  @Post('commit')
  async commit(@Body() dto: AltaMasivaBatchDto, @CurrentUser() user: JwtPayload) {
    const scope = await this.access.resolve(user, 'canCreate');
    return this.service.commit(dto.batchId, scope);
  }
}
