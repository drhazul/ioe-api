import {
  Body,
  Controller,
  Get,
  Ip,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SessionTimeoutService } from './session-timeout.service';
import { UpdateSessionTimeoutDto } from './dto/update-session-timeout.dto';

type SessionUser = { sub: number; sid: string };

@ApiTags('session-timeout')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('session-timeout')
export class SessionTimeoutController {
  constructor(private readonly service: SessionTimeoutService) {}

  @Get('effective')
  effective(@CurrentUser() user: SessionUser) {
    return this.service.getCurrentPolicy(user.sid, Number(user.sub));
  }

  @Post('activity')
  activity(
    @CurrentUser() user: SessionUser,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.service.recordActivity(user.sid, Number(user.sub), {
      ip: String(request.headers['x-forwarded-for'] ?? ip ?? ''),
      userAgent: String(request.headers['user-agent'] ?? ''),
      url: request.originalUrl || request.url,
    });
  }

  @Get('global')
  @UseGuards(AdminOnlyGuard)
  global() {
    return this.service.getGlobalConfig();
  }

  @Put('global')
  @UseGuards(AdminOnlyGuard)
  updateGlobal(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateSessionTimeoutDto,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.service.updateGlobalConfig(
      dto.enabled,
      dto.durationMinutes,
      Number(user.sub),
      {
        ip: String(request.headers['x-forwarded-for'] ?? ip ?? ''),
        userAgent: String(request.headers['user-agent'] ?? ''),
      },
    );
  }
}
