import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { JrqService } from './jrq.service';

const upload = FileInterceptor('file', {
  limits: { files: 1, fileSize: 8 * 1024 * 1024, fields: 1 },
});
@Controller('jrq')
@UseGuards(JwtAuthGuard)
export class JrqController {
  constructor(private readonly service: JrqService) {}
  private async file(user: JwtPayload, template: boolean, front?: string) {
    return new StreamableFile(await this.service.download(user, template, front), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition:
        'attachment; filename="' +
        (template ? 'plantilla-jrq' : 'jerarquias') +
        '.xlsx"',
    });
  }
  @Get('exportar')
  exportar(@CurrentUser() user: JwtPayload, @Query('front') front?: string) {
    return this.file(user, false, front);
  }
  @Get('plantilla')
  plantilla(@CurrentUser() user: JwtPayload, @Query('front') front?: string) {
    return this.file(user, true, front);
  }
  @Get(':tabla')
  list(
    @CurrentUser() user: JwtPayload,
    @Param('tabla') tabla: string,
    @Query('front') front?: string,
    @Query('page') page?: string,
    @Query('search') search?: string,
    @Query('parent') parent?: string,
    @Query('ancestorLevel') ancestorLevel?: string,
    @Query('ancestor') ancestor?: string,
  ) {
    return this.service.list(user, tabla, page, search, parent, front, ancestorLevel, ancestor);
  }
  @Post(':tabla/preview')
  @UseInterceptors(upload)
  preview(
    @CurrentUser() user: JwtPayload,
    @Param('tabla') tabla: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('front') front: string,
  ) {
    return this.service.process(user, tabla, file, false, this.requiredFront(front));
  }
  @Post(':tabla/aplicar')
  @UseInterceptors(upload)
  aplicar(
    @CurrentUser() user: JwtPayload,
    @Param('tabla') tabla: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('token') token: string,
    @Query('front') front: string,
  ) {
    return this.service.process(user, tabla, file, true, this.requiredFront(front), token);
  }

  private requiredFront(front?: string): string {
    if (typeof front !== 'string' || !front.trim()) {
      throw new ForbiddenException(
        'El módulo Front es requerido para importar jerarquías.',
      );
    }
    return front.trim();
  }
}
