import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FrontMenuResponseDto } from './dto/front-menu.dto';
import { BackendPermsResponseDto } from './dto/backend-perms.dto';
import { RoleDatmodulosResponseDto } from './dto/role-datmodulos.dto';
import { GrupmodFrontModEntity } from './entities/grupmod-front-mod.entity';
import { RolGrupmodFrontEntity } from './entities/rol-grupmod-front.entity';
import { RolGrupModuloPermEntity } from './entities/rol-grup-modulo-perm.entity';
import { UsuarioEntity } from '../users/usuario.entity';
import { ModFrontEntity } from './entities/mod-front.entity';
import { UsrGrupmodFrontEntity } from './entities/usr-grupmod-front.entity';

@Injectable()
export class MeService {
  constructor(
    @InjectRepository(GrupmodFrontModEntity)
    private readonly gfmRepo: Repository<GrupmodFrontModEntity>,
    @InjectRepository(RolGrupmodFrontEntity)
    private readonly rgfRepo: Repository<RolGrupmodFrontEntity>,
    @InjectRepository(RolGrupModuloPermEntity)
    private readonly rgmpRepo: Repository<RolGrupModuloPermEntity>,
    @InjectRepository(UsuarioEntity)
    private readonly userRepo: Repository<UsuarioEntity>,
    @InjectRepository(ModFrontEntity)
    private readonly modFrontRepo: Repository<ModFrontEntity>,
    @InjectRepository(UsrGrupmodFrontEntity)
    private readonly ugfRepo: Repository<UsrGrupmodFrontEntity>,
  ) {}

  private async isVentasConsultaEspecial(
    userId: number,
    username?: string,
  ): Promise<boolean> {
    if (
      String(username ?? '')
        .trim()
        .toUpperCase() === '5001'
    )
      return true;
    const user = await this.userRepo.findOne({
      where: { IDUSUARIO: userId },
      relations: { ROL: true },
    });
    const roleName = String(user?.ROL?.NOMBRE ?? '')
      .trim()
      .toUpperCase();
    return (
      roleName === 'ENCARGADO DE SUCURSAL' || roleName === 'ENCARGADO_SUCURSAL'
    );
  }

  async getFrontMenu(
    userId: number,
    roleId: number,
    username?: string,
  ): Promise<FrontMenuResponseDto> {
    if (await this.isVentasConsultaEspecial(userId, username)) {
      return this.getVentasFrontMenu(roleId);
    }
    const { accesoTotal, allowedGroupIds } =
      await this.resolveEffectiveFrontGroups(userId, roleId);

    if (!accesoTotal && (!allowedGroupIds || allowedGroupIds.length === 0)) {
      return { roleId, accesoTotal, grupos: [] };
    }

    const qb = this.gfmRepo
      .createQueryBuilder('gfm')
      .leftJoinAndSelect('gfm.GRUPO', 'grupo')
      .leftJoinAndSelect('gfm.MODULO', 'mod')
      .where('grupo.ACTIVO = 1')
      .andWhere('mod.ACTIVO = 1');

    if (allowedGroupIds && allowedGroupIds.length > 0) {
      qb.andWhere('gfm.IDGRUPMOD_FRONT IN (:...ids)', { ids: allowedGroupIds });
    }

    const rows = await qb.getMany();

    const map = new Map<number, { id: number; nombre: string; items: any[] }>();

    for (const r of rows) {
      const gid = r.IDGRUPMOD_FRONT;

      if (!map.has(gid)) {
        map.set(gid, { id: gid, nombre: r.GRUPO.NOMBRE, items: [] });
      }

      map.get(gid)!.items.push({
        id: r.MODULO.IDMOD_FRONT,
        codigo: r.MODULO.CODIGO,
        nombre: r.MODULO.NOMBRE,
        depto: r.MODULO.DEPTO ?? null,
        activo: !!r.MODULO.ACTIVO,
      });
    }

    const grupos = Array.from(map.values()).sort((a, b) =>
      a.nombre.localeCompare(b.nombre),
    );
    for (const g of grupos)
      g.items.sort((a, b) => a.nombre.localeCompare(b.nombre));

    return {
      roleId,
      accesoTotal,
      grupos,
    };
  }

  async getRoleDatmodulos(
    userId: number,
    roleId: number,
    username?: string,
  ): Promise<RoleDatmodulosResponseDto> {
    if (await this.isVentasConsultaEspecial(userId, username)) {
      const rows = await this.modFrontRepo.find({
        where: { CODIGO: 'MOD_VENTAS', ACTIVO: true },
      });
      return {
        roleId,
        accesoTotal: false,
        modulos: rows.map((m) => ({
          codigo: m.CODIGO,
          nombre: m.NOMBRE,
          depto: m.DEPTO ?? null,
          activo: !!m.ACTIVO,
        })),
      };
    }
    const { accesoTotal, allowedGroupIds } =
      await this.resolveEffectiveFrontGroups(userId, roleId);

    if (accesoTotal) {
      const rows = await this.modFrontRepo.find({
        where: { ACTIVO: true },
      });

      const modulos = rows
        .map((m) => ({
          codigo: m.CODIGO,
          nombre: m.NOMBRE,
          depto: m.DEPTO ?? null,
          activo: !!m.ACTIVO,
        }))
        .sort((a, b) => this.sortModules(a, b));

      return {
        roleId,
        accesoTotal,
        modulos,
      };
    }

    if (!allowedGroupIds || allowedGroupIds.length === 0) {
      return { roleId, accesoTotal, modulos: [] };
    }

    const rel = await this.gfmRepo
      .createQueryBuilder('gfm')
      .leftJoinAndSelect('gfm.MODULO', 'mod')
      .where('mod.ACTIVO = 1')
      .andWhere('gfm.IDGRUPMOD_FRONT IN (:...ids)', { ids: allowedGroupIds })
      .getMany();

    const byId = new Map<number, ModFrontEntity>();
    for (const r of rel) {
      if (r.MODULO) byId.set(r.MODULO.IDMOD_FRONT, r.MODULO);
    }

    const modulos = Array.from(byId.values())
      .map((m) => ({
        codigo: m.CODIGO,
        nombre: m.NOMBRE,
        depto: m.DEPTO ?? null,
        activo: !!m.ACTIVO,
      }))
      .sort((a, b) => this.sortModules(a, b));

    return {
      roleId,
      accesoTotal,
      modulos,
    };
  }

  private async resolveEffectiveFrontGroups(userId: number, roleId: number) {
    const userAssigns = await this.ugfRepo.find({
      where: { IDUSUARIO: userId, ACTIVO: true },
    });
    const sourceAssigns =
      userAssigns.length > 0
        ? userAssigns
        : await this.rgfRepo.find({
            where: { IDROL: roleId, ACTIVO: true },
          });

    const accesoTotal =
      sourceAssigns.some((a) => a.IDGRUPMOD_FRONT === 0) || roleId === 0;
    const allowedGroupIds = accesoTotal
      ? null
      : Array.from(
          new Set(
            sourceAssigns.map((a) => a.IDGRUPMOD_FRONT).filter((x) => x !== 0),
          ),
        );

    return { accesoTotal, allowedGroupIds };
  }

  private async getVentasFrontMenu(
    roleId: number,
  ): Promise<FrontMenuResponseDto> {
    const rows = await this.gfmRepo
      .createQueryBuilder('gfm')
      .leftJoinAndSelect('gfm.GRUPO', 'grupo')
      .leftJoinAndSelect('gfm.MODULO', 'mod')
      .where('grupo.ACTIVO = 1')
      .andWhere('mod.ACTIVO = 1')
      .andWhere('mod.CODIGO = :codigo', { codigo: 'MOD_VENTAS' })
      .getMany();

    const grupos = new Map<
      number,
      { id: number; nombre: string; items: any[] }
    >();
    for (const row of rows) {
      const id = row.IDGRUPMOD_FRONT;
      if (!grupos.has(id)) {
        grupos.set(id, {
          id,
          nombre: row.GRUPO.NOMBRE,
          items: [],
        });
      }
      grupos.get(id)!.items.push({
        id: row.MODULO.IDMOD_FRONT,
        codigo: row.MODULO.CODIGO,
        nombre: row.MODULO.NOMBRE,
        depto: row.MODULO.DEPTO ?? null,
        activo: !!row.MODULO.ACTIVO,
      });
    }

    return {
      roleId,
      accesoTotal: false,
      grupos: Array.from(grupos.values()),
    };
  }

  async getBackendPerms(roleId: number): Promise<BackendPermsResponseDto> {
    const rows = await this.rgmpRepo.find({
      where: { IDROL: roleId, ACTIVO: true },
    });

    const accesoTotal = rows.some((x) => x.IDGRUP_MODULO === 0);

    return {
      roleId,
      accesoTotal,
      permisos: rows.map((r) => ({
        idGrupModulo: r.IDGRUP_MODULO,
        grupNombre: r.IDGRUP_MODULO === 0 ? 'ACCESO_TOTAL' : null,
        canRead: !!r.CAN_READ,
        canCreate: !!r.CAN_CREATE,
        canUpdate: !!r.CAN_UPDATE,
        canDelete: !!r.CAN_DELETE,
        accesoTotal: r.IDGRUP_MODULO === 0,
      })),
    };
  }

  async logFrontModuleCounts(roleId: number) {
    const activos = await this.modFrontRepo.count({ where: { ACTIVO: true } });
    const res = await this.getRoleDatmodulos(0, roleId);
    console.log(
      '[me] MOD_FRONT activos:',
      activos,
      'filtrados:',
      res.modulos.length,
      'roleId:',
      roleId,
    );
    return { roleId, activos, filtrados: res.modulos.length };
  }

  async getProfile(userId: number) {
    const user = await this.userRepo.findOne({
      where: { IDUSUARIO: userId },
      relations: {
        ROL: true,
        DEPARTAMENTO: true,
        SUCURSAL: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    return {
      IDUSUARIO: user.IDUSUARIO,
      USERNAME: user.USERNAME,
      MAIL: user.MAIL,
      ESTATUS: user.ESTATUS,
      NIVEL: user.NIVEL,
      IDROL: user.IDROL,
      ROL: user.ROL ? { id: user.ROL.IDROL, nombre: user.ROL.NOMBRE } : null,
      IDDEPTO: user.IDDEPTO,
      DEPARTAMENTO: user.DEPARTAMENTO
        ? { id: user.DEPARTAMENTO.IDDEPTO, nombre: user.DEPARTAMENTO.NOMBRE }
        : null,
      SUC: user.SUC,
      FORZAR_CAMBIO_PASS: !!user.FORZAR_CAMBIO_PASS,
      SUCURSAL: user.SUCURSAL
        ? { suc: user.SUCURSAL.SUC, desc: user.SUCURSAL.DESC }
        : null,
    };
  }

  private sortModules(
    a: { depto: string | null; nombre: string | null; codigo: string },
    b: { depto: string | null; nombre: string | null; codigo: string },
  ) {
    const deptoA = (a.depto ?? '').toUpperCase();
    const deptoB = (b.depto ?? '').toUpperCase();
    if (deptoA !== deptoB) return deptoA.localeCompare(deptoB);

    const nameA = (a.nombre ?? a.codigo ?? '').toUpperCase();
    const nameB = (b.nombre ?? b.codigo ?? '').toUpperCase();
    return nameA.localeCompare(nameB);
  }
}
