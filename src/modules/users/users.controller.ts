import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { UsersCrudGuard } from './users-crud.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { isAdminIdentity } from '../../common/security/admin-identity';
import { AccessService } from '../access/access.service';

@ApiTags('users')
@ApiBearerAuth('jwt-auth')
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly service: UsersService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @UseGuards(UsersCrudGuard)
  async findAll() {
    return (await this.service.findAll()).map((user) => this.publicUser(user));
  }

  @Get('sugerencias/caja-username')
  @UseGuards(UsersCrudGuard)
  nextCajaUsername() {
    return this.service.nextCajaUsername();
  }

  @Get('administracion/lista')
  @UseGuards(UsersCrudGuard)
  async findAdministrativeList() {
    return (await this.service.findAll()).map((user) => this.publicUser(user));
  }

  @Get('administracion/capacidades')
  async administrativeCapabilities(@CurrentUser() user: unknown) {
    const authorization = await this.access.getEffectiveCrudAuthorization(
      user as { idUsuario?: unknown; sub?: unknown; roleId?: unknown },
      'USUARIOS',
      'users',
    );
    return { canAdminister: authorization.accesoTotal && isAdminIdentity(user) };
  }

  @Get('administracion/:id')
  @UseGuards(UsersCrudGuard)
  async findAdministrativeUser(@Param('id') id: string) {
    return this.publicUser(await this.service.findOne(Number(id)));
  }

  @Get(':id')
  @UseGuards(UsersCrudGuard)
  async findOne(@Param('id') id: string) {
    return this.publicUser(await this.service.findOne(Number(id)));
  }

  @Post()
  @UseGuards(AdminOnlyGuard, UsersCrudGuard)
  async create(@Body() dto: CreateUserDto) {
    return this.publicUser(await this.service.create(dto));
  }

  @Patch(':id')
  @UseGuards(AdminOnlyGuard, UsersCrudGuard)
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.publicUser(await this.service.update(Number(id), dto));
  }

  @Delete(':id')
  @UseGuards(AdminOnlyGuard, UsersCrudGuard)
  remove(@Param('id') id: string) {
    return this.service.remove(Number(id));
  }

  private publicUser<T extends { PASSWORD_HASH?: string }>(user: T): Omit<T, 'PASSWORD_HASH'> {
    const { PASSWORD_HASH: _passwordHash, ...safe } = user;
    return safe;
  }
}
