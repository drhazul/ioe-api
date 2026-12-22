import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/jwt.strategy';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CfdiAccessGuard, CfdiPermission } from '../cfdi-access.guard';
import { ActualizarCorreoConfigDto } from './dto/actualizar-correo-config.dto';
import { ProbarCorreoDto } from './dto/probar-correo.dto';
import { CfdiCorreoService } from './cfdi-correo.service';
import { GoogleOAuthService } from './google-oauth.service';

@ApiTags('cfdi-correo')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard, CfdiAccessGuard)
@Controller('cfdi/correo')
export class CfdiCorreoController {
  constructor(
    private readonly correo: CfdiCorreoService,
    private readonly oauth: GoogleOAuthService,
  ) {}

  @Get('configuracion')
  @CfdiPermission('read', 'cfdi_correo')
  configuracion() {
    return this.correo.configuracion();
  }

  @Put('configuracion')
  @CfdiPermission('update', 'cfdi_correo')
  guardarConfiguracion(@Body() dto: ActualizarCorreoConfigDto) {
    return this.correo.guardarConfiguracion(dto);
  }

  @Post('oauth/iniciar')
  @CfdiPermission('update', 'cfdi_correo')
  iniciarOAuth() {
    return this.oauth.iniciar();
  }

  @Post('prueba')
  @CfdiPermission('update', 'cfdi_correo')
  probar(@Body() dto: ProbarCorreoDto) {
    return this.correo.probar(dto);
  }

  @Get('envios')
  @CfdiPermission('read', 'cfdi_correo')
  envios(@CurrentUser() user: JwtPayload, @Query('limit', new ParseIntPipe({ optional: true })) limit?: number) {
    return this.correo.envios(user, limit ?? 50);
  }

  @Post('envios/:id/reintentar')
  @CfdiPermission('update', 'cfdi_correo')
  reintentar(@CurrentUser() user: JwtPayload, @Param('id', new ParseIntPipe()) id: number) {
    return this.correo.reintentar(user, id);
  }
}
