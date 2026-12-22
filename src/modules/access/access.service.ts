import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, QueryFailedError, Repository } from 'typeorm';
import { ModuloEntity } from '../admin/entities/modulo.entity';
import { GrupModuloEntity } from '../admin/entities/grup-modulo.entity';
import { GrupmodModuloEntity } from '../admin/entities/grupmod-modulo.entity';
import { RolGrupModuloPermEntity } from '../me/entities/rol-grup-modulo-perm.entity';
import { ModFrontEntity } from '../me/entities/mod-front.entity';
import { GrupmodFrontEntity } from '../me/entities/grupmod-front.entity';
import { GrupmodFrontModEntity } from '../me/entities/grupmod-front-mod.entity';
import { RolGrupmodFrontEntity } from '../me/entities/rol-grupmod-front.entity';
import { UsrGrupmodFrontEntity } from '../me/entities/usr-grupmod-front.entity';
import { RolEntity } from '../roles/rol.entity';
import { UsuarioEntity } from '../users/usuario.entity';
import { CreateModuloDto } from './dto/create-modulo.dto';
import { UpdateModuloDto } from './dto/update-modulo.dto';
import { CreateGrupModuloDto } from './dto/create-grup-modulo.dto';
import { UpdateGrupModuloDto } from './dto/update-grup-modulo.dto';
import { AssignModulesToGroupDto } from './dto/assign-modules-to-group.dto';
import { CreateModFrontDto } from './dto/create-mod-front.dto';
import { UpdateModFrontDto } from './dto/update-mod-front.dto';
import { CreateGrupmodFrontDto } from './dto/create-grupmod-front.dto';
import { UpdateGrupmodFrontDto } from './dto/update-grupmod-front.dto';
import { AssignFrontModulesToGroupDto } from './dto/assign-front-modules-to-group.dto';
import { AssignFrontGroupToRoleDto } from './dto/assign-front-group-to-role.dto';
import { AssignFrontGroupToUserDto } from './dto/assign-front-group-to-user.dto';
import { SetFrontCrudPermissionsDto, SetSingleFrontCrudDto } from './dto/front-crud-permissions.dto';
import { expandFrontCrud, hasUnreconciledInactiveFlags, losesDivergentFrontCrud, unionActiveFrontCrud } from './front-crud-union';
import { getFrontBackendCandidates, unmappedFrontReason } from './front-backend-catalog';
import { parseIdentityNumber } from '../../common/security/admin-identity';

type FrontCrudPermission = {
  idModFront: number;
  idModulo: number;
  codigoFront?: string;
  nombreFront?: string;
  codigoBackend?: string;
  nombreBackend?: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  activo: boolean;
};

type FrontCrudBackendMapping = {
  idModFront: number;
  codigoFront: string;
  backends: Array<{ codigo: string; idModulo: number }>;
};

export type EffectiveCrudPermissions = Pick<
  FrontCrudPermission,
  'canRead' | 'canCreate' | 'canUpdate' | 'canDelete'
>;

export type EffectiveCrudAuthorization = {
  accesoTotal: boolean;
  permissions: EffectiveCrudPermissions;
};

@Injectable()
export class AccessService {
  constructor(
    @InjectRepository(ModuloEntity)
    private readonly modRepo: Repository<ModuloEntity>,
    @InjectRepository(GrupModuloEntity)
    private readonly grupRepo: Repository<GrupModuloEntity>,
    @InjectRepository(GrupmodModuloEntity)
    private readonly gmmRepo: Repository<GrupmodModuloEntity>,
    @InjectRepository(RolGrupModuloPermEntity)
    private readonly rgmpRepo: Repository<RolGrupModuloPermEntity>,
    @InjectRepository(ModFrontEntity)
    private readonly modFrontRepo: Repository<ModFrontEntity>,
    @InjectRepository(GrupmodFrontEntity)
    private readonly grupFrontRepo: Repository<GrupmodFrontEntity>,
    @InjectRepository(GrupmodFrontModEntity)
    private readonly gfmRepo: Repository<GrupmodFrontModEntity>,
    @InjectRepository(RolGrupmodFrontEntity)
    private readonly rgfRepo: Repository<RolGrupmodFrontEntity>,
    @InjectRepository(UsrGrupmodFrontEntity)
    private readonly ugfRepo: Repository<UsrGrupmodFrontEntity>,
    @InjectRepository(RolEntity)
    private readonly rolRepo: Repository<RolEntity>,
    @InjectRepository(UsuarioEntity)
    private readonly userRepo: Repository<UsuarioEntity>,
  ) {}

  private parseDate(value?: string) {
    return value ? new Date(value) : undefined;
  }

  private nowOr(value?: string) {
    return value ? new Date(value) : new Date();
  }

  // -------- MODULOS BACKEND --------
  listModulos(includeInactives = false) {
    return this.modRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { CODIGO: 'ASC' },
    });
  }

  async createModulo(dto: CreateModuloDto) {
    const exists = await this.modRepo.exist({ where: { CODIGO: dto.CODIGO } });
    if (exists) throw new ConflictException(`CODIGO ${dto.CODIGO} ya existe`);

    const entity = this.modRepo.create({
      CODIGO: dto.CODIGO,
      NOMBRE: dto.NOMBRE,
      ACTIVO: dto.ACTIVO ?? true,
      FCNR: this.nowOr(dto.FCNR),
    });
    return this.modRepo.save(entity);
  }

  async updateModulo(id: number, dto: UpdateModuloDto) {
    const row = await this.modRepo.findOne({ where: { IDMODULO: id } });
    if (!row) throw new NotFoundException(`MODULO ${id} no existe`);

    if (dto.CODIGO && dto.CODIGO !== row.CODIGO) {
      const exists = await this.modRepo.exist({
        where: { CODIGO: dto.CODIGO },
      });
      if (exists) throw new ConflictException(`CODIGO ${dto.CODIGO} ya existe`);
    }

    const partial: Partial<ModuloEntity> = {
      ...dto,
    } as Partial<ModuloEntity>;

    if (dto.FCNR !== undefined) partial.FCNR = this.parseDate(dto.FCNR);

    const updated = this.modRepo.merge(row, partial);
    return this.modRepo.save(updated);
  }

  async deleteModulo(id: number) {
    const row = await this.modRepo.findOne({ where: { IDMODULO: id } });
    if (!row) throw new NotFoundException(`MODULO ${id} no existe`);

    try {
      await this.modRepo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar el módulo ${row.CODIGO} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }
    return { deleted: true, IDMODULO: id };
  }

  // -------- GRUPOS BACKEND --------
  listGruposModulo(includeInactives = false) {
    return this.grupRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { NOMBRE: 'ASC' },
    });
  }

  async createGrupoModulo(dto: CreateGrupModuloDto) {
    const entity = this.grupRepo.create({
      NOMBRE: dto.NOMBRE,
      ACTIVO: dto.ACTIVO ?? true,
      FCNR: this.nowOr(dto.FCNR),
    });
    return this.grupRepo.save(entity);
  }

  async updateGrupoModulo(id: number, dto: UpdateGrupModuloDto) {
    const row = await this.grupRepo.findOne({ where: { IDGRUP_MODULO: id } });
    if (!row) throw new NotFoundException(`GRUP_MODULO ${id} no existe`);

    const partial: Partial<GrupModuloEntity> = {
      ...dto,
    } as Partial<GrupModuloEntity>;

    if (dto.FCNR !== undefined) partial.FCNR = this.parseDate(dto.FCNR);

    const updated = this.grupRepo.merge(row, partial);
    return this.grupRepo.save(updated);
  }

  async deleteGrupoModulo(id: number) {
    const row = await this.grupRepo.findOne({ where: { IDGRUP_MODULO: id } });
    if (!row) throw new NotFoundException(`GRUP_MODULO ${id} no existe`);

    try {
      await this.grupRepo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar el grupo ${row.NOMBRE} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }

    return { deleted: true, IDGRUP_MODULO: id };
  }

  async getGrupoModulos(id: number) {
    const group = await this.grupRepo.findOne({ where: { IDGRUP_MODULO: id } });
    if (!group) throw new NotFoundException(`GRUP_MODULO ${id} no existe`);

    const rel = await this.gmmRepo.find({ where: { IDGRUP_MODULO: id } });
    const ids = rel.map((r) => r.IDMODULO);
    if (ids.length === 0) return [];

    const mods = await this.modRepo.find({ where: { IDMODULO: In(ids) } });
    const byId = new Map(mods.map((m) => [m.IDMODULO, m]));

    return ids
      .map((mid) => byId.get(mid))
      .filter((m): m is ModuloEntity => !!m)
      .map((m) => ({
        idModulo: m.IDMODULO,
        codigo: m.CODIGO,
        nombre: m.NOMBRE,
        activo: !!m.ACTIVO,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  async setGrupoModulos(id: number, dto: AssignModulesToGroupDto) {
    const group = await this.grupRepo.findOne({ where: { IDGRUP_MODULO: id } });
    if (!group) throw new NotFoundException(`GRUP_MODULO ${id} no existe`);

    const ids = Array.from(new Set((dto.idModulos ?? []).map(Number)));

    if (ids.length > 0) {
      const mods = await this.modRepo.find({ where: { IDMODULO: In(ids) } });
      const found = new Set(mods.map((m) => m.IDMODULO));
      const missing = ids.filter((mid) => !found.has(mid));
      if (missing.length) {
        throw new NotFoundException(
          `No existen módulos: ${missing.join(', ')}`,
        );
      }
    }

    await this.gmmRepo.manager.transaction(async (manager) => {
      await manager.delete(GrupmodModuloEntity, { IDGRUP_MODULO: id });
      if (ids.length === 0) return;
      const rows = ids.map((mid) =>
        manager.create(GrupmodModuloEntity, {
          IDGRUP_MODULO: id,
          IDMODULO: mid,
        }),
      );
      await manager.save(GrupmodModuloEntity, rows);
    });

    return { idGrupModulo: id, idModulos: ids };
  }

  async deleteGrupoModuloRel(id: number, idModulo: number) {
    await this.gmmRepo.delete({ IDGRUP_MODULO: id, IDMODULO: idModulo });
    return { deleted: true, IDGRUP_MODULO: id, IDMODULO: idModulo };
  }

  // -------- ROLES --------
  listRoles(includeInactives = false) {
    return this.rolRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { NOMBRE: 'ASC' },
    });
  }

  async listUsers(includeInactives = false, suc?: string, idDepto?: number) {
    const qb = this.userRepo
      .createQueryBuilder('u')
      .leftJoin('u.DEPARTAMENTO', 'd')
      .leftJoin('u.SUCURSAL', 's')
      .select([
        'u.IDUSUARIO AS IDUSUARIO',
        'u.USERNAME AS USERNAME',
        'u.NOMBRE AS NOMBRE',
        'u.APELLIDOS AS APELLIDOS',
        'u.MAIL AS MAIL',
        'u.ESTATUS AS ESTATUS',
        'u.IDDEPTO AS IDDEPTO',
        'u.SUC AS SUC',
        'd.NOMBRE AS DEPTO_NOMBRE',
        's.[DESC] AS SUC_DESC',
      ])
      .orderBy('u.USERNAME', 'ASC');

    if (!includeInactives) {
      qb.andWhere(`u.ESTATUS = 'ACTIVO'`);
    }
    if ((suc ?? '').trim().length > 0) {
      qb.andWhere('u.SUC = :suc', { suc: suc!.trim() });
    }
    if (idDepto != null && Number.isFinite(idDepto)) {
      qb.andWhere('u.IDDEPTO = :idDepto', { idDepto });
    }

    return qb.getRawMany();
  }

  // -------- PERMISOS BACKEND --------
  async getBackendPerms(roleId: number, includeInactives = false) {
    const grupos = await this.grupRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { NOMBRE: 'ASC' },
    });

    const modulos = await this.modRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
    });

    const rel = grupos.length
      ? await this.gmmRepo.find({
          where: { IDGRUP_MODULO: In(grupos.map((g) => g.IDGRUP_MODULO)) },
        })
      : [];

    const modsById = new Map(modulos.map((m) => [m.IDMODULO, m]));
    const modsByGroup = new Map<number, ModuloEntity[]>();

    for (const g of grupos) modsByGroup.set(g.IDGRUP_MODULO, []);

    for (const r of rel) {
      const mod = modsById.get(r.IDMODULO);
      const list = modsByGroup.get(r.IDGRUP_MODULO);
      if (!mod || !list) continue;
      list.push(mod);
    }

    const perms = await this.rgmpRepo.find({ where: { IDROL: roleId } });
    const permByGroup = new Map(perms.map((p) => [p.IDGRUP_MODULO, p]));

    const items = grupos.map((g) => {
      const perm = permByGroup.get(g.IDGRUP_MODULO);
      const modList = (modsByGroup.get(g.IDGRUP_MODULO) ?? [])
        .map((m) => ({
          idModulo: m.IDMODULO,
          codigo: m.CODIGO,
          nombre: m.NOMBRE,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre));

      return {
        idGrupModulo: g.IDGRUP_MODULO,
        grupoNombre: g.NOMBRE,
        canRead: perm ? !!perm.CAN_READ : false,
        canCreate: perm ? !!perm.CAN_CREATE : false,
        canUpdate: perm ? !!perm.CAN_UPDATE : false,
        canDelete: perm ? !!perm.CAN_DELETE : false,
        activo: perm ? !!perm.ACTIVO : false,
        modulos: modList,
      };
    });

    const totalPerm = permByGroup.get(0);
    items.unshift({
      idGrupModulo: 0,
      grupoNombre: 'ACCESO_TOTAL',
      canRead: totalPerm ? !!totalPerm.CAN_READ : false,
      canCreate: totalPerm ? !!totalPerm.CAN_CREATE : false,
      canUpdate: totalPerm ? !!totalPerm.CAN_UPDATE : false,
      canDelete: totalPerm ? !!totalPerm.CAN_DELETE : false,
      activo: totalPerm ? !!totalPerm.ACTIVO : false,
      modulos: [],
    });

    return items;
  }

  // -------- MODULOS FRONT --------
  listModFront(includeInactives = false) {
    return this.modFrontRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { CODIGO: 'ASC' },
    });
  }

  async createModFront(dto: CreateModFrontDto) {
    const exists = await this.modFrontRepo.exist({
      where: { CODIGO: dto.CODIGO },
    });
    if (exists) throw new ConflictException(`CODIGO ${dto.CODIGO} ya existe`);

    const entity = this.modFrontRepo.create({
      CODIGO: dto.CODIGO,
      NOMBRE: dto.NOMBRE,
      DEPTO: dto.DEPTO ?? null,
      ACTIVO: dto.ACTIVO ?? true,
      FCNR: this.nowOr(dto.FCNR),
    });
    return this.modFrontRepo.save(entity);
  }

  async updateModFront(id: number, dto: UpdateModFrontDto) {
    const row = await this.modFrontRepo.findOne({ where: { IDMOD_FRONT: id } });
    if (!row) throw new NotFoundException(`MOD_FRONT ${id} no existe`);

    if (dto.CODIGO && dto.CODIGO !== row.CODIGO) {
      const exists = await this.modFrontRepo.exist({
        where: { CODIGO: dto.CODIGO },
      });
      if (exists) throw new ConflictException(`CODIGO ${dto.CODIGO} ya existe`);
    }

    const partial: Partial<ModFrontEntity> = {
      ...dto,
    } as Partial<ModFrontEntity>;

    if (dto.DEPTO !== undefined) partial.DEPTO = dto.DEPTO ?? null;

    if (dto.FCNR !== undefined) partial.FCNR = this.parseDate(dto.FCNR);

    const updated = this.modFrontRepo.merge(row, partial);
    return this.modFrontRepo.save(updated);
  }

  async deleteModFront(id: number) {
    const row = await this.modFrontRepo.findOne({ where: { IDMOD_FRONT: id } });
    if (!row) throw new NotFoundException(`MOD_FRONT ${id} no existe`);

    try {
      await this.modFrontRepo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar el módulo ${row.CODIGO} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }

    return { deleted: true, IDMOD_FRONT: id };
  }

  // -------- GRUPOS FRONT --------
  listGruposFront(includeInactives = false) {
    return this.grupFrontRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { NOMBRE: 'ASC' },
    });
  }

  async createGrupoFront(dto: CreateGrupmodFrontDto) {
    const entity = this.grupFrontRepo.create({
      NOMBRE: dto.NOMBRE,
      ACTIVO: dto.ACTIVO ?? true,
      FCNR: this.nowOr(dto.FCNR),
    });
    return this.grupFrontRepo.save(entity);
  }

  async updateGrupoFront(id: number, dto: UpdateGrupmodFrontDto) {
    const row = await this.grupFrontRepo.findOne({
      where: { IDGRUPMOD_FRONT: id },
    });
    if (!row) throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);

    const partial: Partial<GrupmodFrontEntity> = {
      ...dto,
    } as Partial<GrupmodFrontEntity>;

    if (dto.FCNR !== undefined) partial.FCNR = this.parseDate(dto.FCNR);

    const updated = this.grupFrontRepo.merge(row, partial);
    return this.grupFrontRepo.save(updated);
  }

  async deleteGrupoFront(id: number) {
    const row = await this.grupFrontRepo.findOne({
      where: { IDGRUPMOD_FRONT: id },
    });
    if (!row) throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);

    try {
      await this.grupFrontRepo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar el grupo ${row.NOMBRE} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }

    return { deleted: true, IDGRUPMOD_FRONT: id };
  }

  async getGrupoFrontMods(id: number) {
    const group = await this.grupFrontRepo.findOne({
      where: { IDGRUPMOD_FRONT: id },
    });
    if (!group) throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);

    const rel = await this.gfmRepo.find({ where: { IDGRUPMOD_FRONT: id } });
    const ids = rel.map((r) => r.IDMOD_FRONT);
    if (ids.length === 0) return [];

    const mods = await this.modFrontRepo.find({
      where: { IDMOD_FRONT: In(ids) },
    });
    const byId = new Map(mods.map((m) => [m.IDMOD_FRONT, m]));

    return ids
      .map((mid) => byId.get(mid))
      .filter((m): m is ModFrontEntity => !!m)
      .map((m) => ({
        idModFront: m.IDMOD_FRONT,
        codigo: m.CODIGO,
        nombre: m.NOMBRE,
        depto: m.DEPTO ?? null,
        activo: !!m.ACTIVO,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  async setGrupoFrontMods(id: number, dto: AssignFrontModulesToGroupDto) {
    const group = await this.grupFrontRepo.findOne({
      where: { IDGRUPMOD_FRONT: id },
    });
    if (!group) throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);

    const ids = Array.from(new Set((dto.idModFront ?? []).map(Number)));

    if (ids.length > 0) {
      const mods = await this.modFrontRepo.find({
        where: { IDMOD_FRONT: In(ids) },
      });
      const found = new Set(mods.map((m) => m.IDMOD_FRONT));
      const missing = ids.filter((mid) => !found.has(mid));
      if (missing.length) {
        throw new NotFoundException(
          `No existen módulos front: ${missing.join(', ')}`,
        );
      }
    }

    await this.gfmRepo.manager.transaction(async (manager) => {
      const lockedGroup = await manager.findOne(GrupmodFrontEntity, {
        where: { IDGRUPMOD_FRONT: id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedGroup)
        throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);
      const current = await manager.find(GrupmodFrontModEntity, {
        where: { IDGRUPMOD_FRONT: id },
      });
      const currentIds = new Set(current.map((row) => row.IDMOD_FRONT));
      if (dto.expectedIdModFront !== undefined) {
        const expected = new Set(dto.expectedIdModFront.map(Number));
        if (
          expected.size !== currentIds.size ||
          [...expected].some((mid) => !currentIds.has(mid))
        ) {
          throw new ConflictException(
            'El grupo cambió; recarga sus módulos antes de guardar',
          );
        }
      }
      const desiredIds = new Set(ids);
      const removed = [...currentIds].filter((mid) => !desiredIds.has(mid));
      if (removed.length && dto.expectedIdModFront === undefined) {
        throw new ConflictException(
          'Envía expectedIdModFront para quitar módulos del grupo',
        );
      }
      if (removed.length) {
        const configured = await manager.query(
          `SELECT COUNT_BIG(*) AS total
           FROM dbo.GRUPMOD_FRONT_PERM
           WHERE IDGRUPMOD_FRONT = @0 AND IDMOD_FRONT IN (${removed
             .map((_, index) => `@${index + 1}`)
             .join(', ')})`,
          [id, ...removed],
        );
        if (Number(configured[0]?.total) > 0) {
          throw new ConflictException(
            'Revoca primero los permisos CRUD de los módulos que quitarás del grupo',
          );
        }
        await manager.delete(GrupmodFrontModEntity, {
          IDGRUPMOD_FRONT: id,
          IDMOD_FRONT: In(removed),
        });
      }
      const rows = ids
        .filter((mid) => !currentIds.has(mid))
        .map((mid) =>
          manager.create(GrupmodFrontModEntity, {
            IDGRUPMOD_FRONT: id,
            IDMOD_FRONT: mid,
          }),
        );
      if (rows.length) await manager.save(GrupmodFrontModEntity, rows);
    });

    return { idGrupmodFront: id, idModFront: ids };
  }

  async getGrupoFrontCrudPermissions(
    id: number,
  ): Promise<FrontCrudPermission[]> {
    if (id === 0) {
      throw new BadRequestException(
        'ACCESO_TOTAL no requiere configuración CRUD por módulo',
      );
    }
    await this.ensureFrontGroupExists(id);
    return this.gfmRepo.manager.query(
      `SELECT p.IDMOD_FRONT AS idModFront, mf.CODIGO AS codigoFront,
              mf.NOMBRE AS nombreFront, p.IDMODULO AS idModulo,
              m.CODIGO AS codigoBackend, m.NOMBRE AS nombreBackend,
              p.CAN_READ AS canRead, p.CAN_CREATE AS canCreate,
              p.CAN_UPDATE AS canUpdate, p.CAN_DELETE AS canDelete,
              p.ACTIVO AS activo
       FROM dbo.GRUPMOD_FRONT_PERM p
       INNER JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT = p.IDMOD_FRONT
       INNER JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
       WHERE p.IDGRUPMOD_FRONT = @0
       ORDER BY mf.NOMBRE, m.NOMBRE`,
      [id],
    );
  }

  async getGrupoFrontCrudSummary(id: number) {
    const rows = await this.getGrupoFrontCrudPermissions(id);
    const normalized = this.normalizeFrontCrudPermissions(rows);
    const flags = unionActiveFrontCrud(normalized);
    const frontIds = [...new Set(normalized.map((row) => row.idModFront))];
    return frontIds.map((idModFront) => {
      const related = rows.filter((row) => Number(row.idModFront) === idModFront);
      const allRows = normalized.filter((row) => row.idModFront === idModFront);
      const activeFlags = flags.get(idModFront);
      const permissions = activeFlags ?? unionActiveFrontCrud(allRows.map((row) => ({ ...row, activo: true }))).get(idModFront)!;
      return {
        idModFront,
        codigoFront: related[0]?.codigoFront,
        nombreFront: related[0]?.nombreFront,
        ...permissions,
        activo: !!activeFlags,
        pendienteConciliacion: hasUnreconciledInactiveFlags(normalized, idModFront),
        backends: related.map((row) => ({
          idModulo: Number(row.idModulo),
          codigoBackend: row.codigoBackend,
          nombreBackend: row.nombreBackend,
          activo: row.activo === true || Number(row.activo) === 1,
        })),
      };
    });
  }

  async getGrupoFrontBackendCandidates(id: number) {
    const [fronts, backends] = await Promise.all([
      this.getGrupoFrontMods(id),
      this.modRepo.find(),
    ]);
    return fronts.map((front) => ({
      ...front,
      ...unmappedFrontReason(front.codigo),
      candidatos: getFrontBackendCandidates(front.codigo).map((code) => {
        const matches = backends.filter((row) => row.CODIGO.trim().toLowerCase() === code.toLowerCase());
        return {
          codigo: code,
          idModulo: matches.length === 1 ? matches[0].IDMODULO : null,
          activo: matches.length === 1 && !!matches[0].ACTIVO,
          ambiguo: matches.length > 1,
        };
      }),
    }));
  }

  async setSingleFrontCrudPermissions(id: number, dto: SetSingleFrontCrudDto) {
    const candidates = await this.getGrupoFrontBackendCandidates(id);
    const front = candidates.find((item) => item.idModFront === dto.idModFront);
    if (!front?.activo || !front.candidatos.length ||
        front.candidatos.some((item) => !item.activo || item.ambiguo || item.idModulo === null)) {
      throw new BadRequestException('Módulo Front o relaciones Backend no disponibles');
    }
    const expected = this.normalizeFrontCrudPermissions(dto.expectedPermisos);
    const hasInactiveConflict = hasUnreconciledInactiveFlags(expected, dto.idModFront);
    if (hasInactiveConflict && dto.preserveInactiveMaximum !== true) {
      throw new ConflictException('Existen permisos inactivos pendientes de conciliación');
    }
    const desiredFlags = dto.preserveInactiveMaximum === true
      ? unionActiveFrontCrud(expected
          .filter((row) => row.idModFront === dto.idModFront)
          .map((row) => ({ ...row, activo: true }))).get(dto.idModFront)
      : undefined;
    const flags = desiredFlags ? {
      canRead: dto.canRead || desiredFlags.canRead,
      canCreate: dto.canCreate || desiredFlags.canCreate,
      canUpdate: dto.canUpdate || desiredFlags.canUpdate,
      canDelete: dto.canDelete || desiredFlags.canDelete,
      activo: dto.activo,
    } : dto;
    let desired: FrontCrudPermission[];
    try {
      desired = expandFrontCrud(expected, dto.idModFront,
        front.candidatos.map((item) => item.idModulo as number), flags);
    } catch {
      throw new ConflictException('Existen relaciones Backend no conciliadas para el módulo Front');
    }
    const reconciledFront = desired.find((row) => row.idModFront === dto.idModFront);
    if (reconciledFront && losesDivergentFrontCrud(expected, dto.idModFront, reconciledFront)) {
      throw new ConflictException('Concilia primero las banderas con el mayor permiso de cada Backend');
    }
    return this.setGrupoFrontCrudPermissions(id, { permisos: desired, expectedPermisos: expected }, [{
      idModFront: front.idModFront,
      codigoFront: front.codigo,
      backends: front.candidatos.map((item) => ({ codigo: item.codigo, idModulo: item.idModulo as number })),
    }]);
  }

  async setLegacyFrontCrudPermissions(id: number, dto: SetFrontCrudPermissionsDto) {
    const expected = this.normalizeFrontCrudPermissions(dto.expectedPermisos);
    const desired = this.normalizeFrontCrudPermissions(dto.permisos);
    const keyFor = (row: FrontCrudPermission) => `${row.idModFront}:${row.idModulo}`;
    const expectedKeys = new Set(expected.map(keyFor));
    const desiredKeys = new Set(desired.map(keyFor));
    if (desired.some((row) => !expectedKeys.has(keyFor(row)))) {
      throw new BadRequestException('Las relaciones nuevas se configuran desde el módulo Front');
    }
    if (expectedKeys.size !== expected.length || desiredKeys.size !== desired.length ||
        expectedKeys.size !== desiredKeys.size || expected.some((row) => !desiredKeys.has(keyFor(row)))) {
      throw new BadRequestException(
        'El contrato legado requiere el snapshot completo; use la configuración por Front para conciliar relaciones',
      );
    }
    const touched = new Set<number>();
    for (const row of expected) {
      const next = desired.find((item) => keyFor(item) === keyFor(row));
      if (!next || JSON.stringify(next) !== JSON.stringify(row)) touched.add(row.idModFront);
    }
    const mappings: Array<{ idModFront: number; codigoFront: string; backends: Array<{ codigo: string; idModulo: number }> }> = [];
    const candidates = touched.size ? await this.getGrupoFrontBackendCandidates(id) : [];
    for (const front of touched) {
      const previousRows = expected.filter((row) => row.idModFront === front);
      const nextRows = desired.filter((row) => row.idModFront === front);
      const candidateFront = candidates.find((item) => item.idModFront === front);
      if (!candidateFront?.activo || !candidateFront.candidatos.length || candidateFront.candidatos.some(
        (item) => !item.activo || item.ambiguo || item.idModulo === null,
      )) {
        throw new BadRequestException('El módulo Front no tiene un mapa Front/Backend canónico disponible');
      }
      const canonicalBackendIds = candidateFront.candidatos.map((item) => item.idModulo as number);
      const previousBackendIds = previousRows.map((row) => row.idModulo);
      if (previousBackendIds.length !== canonicalBackendIds.length ||
          new Set(previousBackendIds).size !== previousBackendIds.length ||
          canonicalBackendIds.some((backendId) => !previousBackendIds.includes(backendId))) {
        throw new ConflictException(
          'Las relaciones guardadas no coinciden con el mapa canónico; concilie desde la configuración por Front',
        );
      }
      if (hasUnreconciledInactiveFlags(expected, front)) {
        throw new ConflictException('Existen permisos inactivos pendientes de conciliación');
      }
      const maximumRows = nextRows.some((row) => row.activo)
        ? nextRows.filter((row) => row.activo)
        : nextRows;
      const maximum = maximumRows.reduce((flags, row) => ({
        canRead: flags.canRead || row.canRead,
        canCreate: flags.canCreate || row.canCreate,
        canUpdate: flags.canUpdate || row.canUpdate,
        canDelete: flags.canDelete || row.canDelete,
      }), { canRead: false, canCreate: false, canUpdate: false, canDelete: false });
      const uniformDesired = {
        ...maximum,
        activo: nextRows.some((row) => row.activo),
      };
      if (losesDivergentFrontCrud(previousRows, front, uniformDesired)) {
        throw new ConflictException('Concilia primero las banderas con el mayor permiso de cada Backend');
      }
      for (const row of nextRows) Object.assign(row, uniformDesired);
      mappings.push({
        idModFront: candidateFront.idModFront,
        codigoFront: candidateFront.codigo,
        backends: candidateFront.candidatos.map((item) => ({
          codigo: item.codigo,
          idModulo: item.idModulo as number,
        })),
      });
    }
    return this.setGrupoFrontCrudPermissions(id, { permisos: desired, expectedPermisos: expected }, mappings);
  }

  async setGrupoFrontCrudPermissions(
    id: number,
    dto: SetFrontCrudPermissionsDto,
    expectedMapping?: FrontCrudBackendMapping | FrontCrudBackendMapping[],
  ) {
    if (id === 0) {
      throw new BadRequestException(
        'ACCESO_TOTAL no requiere configuración CRUD por módulo',
      );
    }
    const desired = this.normalizeFrontCrudPermissions(dto.permisos ?? []);
    const expected = this.normalizeFrontCrudPermissions(
      dto.expectedPermisos ?? [],
    );
    if (
      new Set(desired.map((row) => this.frontCrudPermissionKey(row))).size !==
      desired.length
    ) {
      throw new BadRequestException(
        'La matriz CRUD contiene módulos duplicados',
      );
    }

    await this.gfmRepo.manager.transaction(async (manager) => {
      await this.applyGrupoFrontCrudPermissionsInTransaction(
        manager,
        id,
        desired,
        expected,
        expectedMapping,
      );
    });

    return { idGrupmodFront: id, permisos: desired };
  }

  private async applyGrupoFrontCrudPermissionsInTransaction(
    manager: EntityManager,
    id: number,
    desired: FrontCrudPermission[],
    expected: FrontCrudPermission[],
    expectedMapping?: FrontCrudBackendMapping | FrontCrudBackendMapping[],
  ) {
    // Transaction phases: lock group and snapshot grants, validate mapping,
    // validate memberships/modules, then apply the existing diff.
    await this.lockGrupoFrontCrud(manager, id);
    const current = await this.loadAndValidateGrupoFrontCrudSnapshot(
      manager,
      id,
      expected,
    );
    await this.validateCanonicalGrupoFrontCrudMappings(
      manager,
      expectedMapping,
    );

    const currentByKey = new Map(
      current.map((row) => [this.frontCrudPermissionKey(row), row]),
    );
    const changed = desired.filter((row) => {
      const previous = currentByKey.get(this.frontCrudPermissionKey(row));
      return !previous || JSON.stringify(previous) !== JSON.stringify(row);
    });
    await this.validateGrupoFrontCrudModuleIds(manager, id, changed, 'front');
    await this.validateGrupoFrontCrudModuleIds(manager, id, changed, 'backend');
    await this.persistGrupoFrontCrudChanges(
      manager,
      id,
      current,
      currentByKey,
      desired,
    );
  }

  private async lockGrupoFrontCrud(manager: EntityManager, id: number) {
    const groups = await manager.query(
      `SELECT TOP (1) IDGRUPMOD_FRONT
       FROM dbo.GRUPMOD_FRONT WITH (UPDLOCK, HOLDLOCK)
       WHERE IDGRUPMOD_FRONT = @0`,
      [id],
    );
    if (!groups.length)
      throw new NotFoundException(`GRUPMOD_FRONT ${id} no existe`);
  }

  private async loadAndValidateGrupoFrontCrudSnapshot(
    manager: EntityManager,
    id: number,
    expected: FrontCrudPermission[],
  ) {
    const current = this.normalizeFrontCrudPermissions(
      await manager.query(
        `SELECT IDMOD_FRONT AS idModFront, IDMODULO AS idModulo,
                CAN_READ AS canRead, CAN_CREATE AS canCreate,
                CAN_UPDATE AS canUpdate, CAN_DELETE AS canDelete,
                ACTIVO AS activo
         FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
         WHERE IDGRUPMOD_FRONT = @0
         ORDER BY IDMOD_FRONT, IDMODULO`,
        [id],
      ),
    );
    if (JSON.stringify(current) !== JSON.stringify(expected)) {
      throw new ConflictException(
        'El grupo cambió; recarga permisos CRUD antes de guardar',
      );
    }
    return current;
  }

  private async validateCanonicalGrupoFrontCrudMappings(
    manager: EntityManager,
    expectedMapping?: FrontCrudBackendMapping | FrontCrudBackendMapping[],
  ) {
    const expectedMappings = this.normalizeFrontCrudBackendMappings(
      expectedMapping,
    );
    if (!expectedMappings.length) return;

    const frontRows = await manager.query(
      `SELECT IDMOD_FRONT, CODIGO, ACTIVO FROM dbo.MOD_FRONT WITH (HOLDLOCK)`,
    );
    const backendRows = await manager.query(
      `SELECT IDMODULO, CODIGO, ACTIVO FROM dbo.MODULO WITH (HOLDLOCK)`,
    );
    for (const mapping of expectedMappings) {
      this.validateCanonicalGrupoFrontCrudMapping(
        mapping,
        frontRows,
        backendRows,
      );
    }
  }

  private normalizeFrontCrudBackendMappings(
    expectedMapping?: FrontCrudBackendMapping | FrontCrudBackendMapping[],
  ): FrontCrudBackendMapping[] {
    return expectedMapping
      ? Array.isArray(expectedMapping)
        ? expectedMapping
        : [expectedMapping]
      : [];
  }

  private validateCanonicalGrupoFrontCrudMapping(
    mapping: FrontCrudBackendMapping,
    frontRows: Array<Record<string, unknown>>,
    backendRows: Array<Record<string, unknown>>,
  ) {
    this.validateCanonicalGrupoFrontModule(mapping, frontRows);
    this.validateCanonicalGrupoBackendCodes(mapping);
    this.validateGrupoFrontCrudBackendCatalog(mapping, backendRows);
  }

  private validateCanonicalGrupoFrontModule(
    mapping: FrontCrudBackendMapping,
    frontRows: Array<Record<string, unknown>>,
  ) {
    const currentFront = frontRows.find(
      (row) => Number(row.IDMOD_FRONT) === mapping.idModFront,
    );
    if (
      !currentFront ||
      !currentFront.ACTIVO ||
      String(currentFront.CODIGO).trim().toUpperCase() !==
        mapping.codigoFront.trim().toUpperCase()
    ) {
      throw new ConflictException(
        'El módulo Front cambió; recarga antes de guardar',
      );
    }
  }

  private validateCanonicalGrupoBackendCodes(
    mapping: FrontCrudBackendMapping,
  ) {
    const canonicalCodes = getFrontBackendCandidates(
      mapping.codigoFront,
    ).map((code) => code.toLowerCase());
    const mappedCodes = mapping.backends.map((backend) =>
      backend.codigo.trim().toLowerCase(),
    );
    if (
      !canonicalCodes.length ||
      canonicalCodes.length !== mappedCodes.length ||
      new Set(mappedCodes).size !== mappedCodes.length ||
      canonicalCodes.some((code) => !mappedCodes.includes(code))
    ) {
      throw new ConflictException(
        'El mapa Front/Backend canónico cambió; recarga antes de guardar',
      );
    }
  }

  private validateGrupoFrontCrudBackendCatalog(
    mapping: FrontCrudBackendMapping,
    backendRows: Array<Record<string, unknown>>,
  ) {
    for (const backend of mapping.backends) {
      const matches = backendRows.filter(
        (row) =>
          String(row.CODIGO).trim().toLowerCase() ===
          backend.codigo.trim().toLowerCase(),
      );
      if (
        matches.length !== 1 ||
        Number(matches[0].IDMODULO) !== backend.idModulo ||
        !matches[0].ACTIVO
      ) {
        throw new ConflictException(
          'Los módulos Backend cambiaron; recarga antes de guardar',
        );
      }
    }
  }

  private async validateGrupoFrontCrudModuleIds(
    manager: EntityManager,
    id: number,
    changed: FrontCrudPermission[],
    kind: 'front' | 'backend',
  ) {
    const modules = kind === 'front'
      ? await manager.query(
          `SELECT IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD
           WHERE IDGRUPMOD_FRONT = @0`,
          [id],
        )
      : await manager.query(
          `SELECT IDMODULO FROM dbo.MODULO WHERE ACTIVO = 1`,
        );
    const idColumn = kind === 'front' ? 'IDMOD_FRONT' : 'IDMODULO';
    const allowedIds = new Set<number>(
      modules.map((row) => Number(row[idColumn])),
    );
    const changedIds = changed.map((row) =>
      kind === 'front' ? row.idModFront : row.idModulo,
    );
    const missing = [...new Set(changedIds)].filter(
      (moduleId) => !allowedIds.has(moduleId),
    );
    if (!missing.length) return;

    const ids = missing.join(', ');
    throw new BadRequestException(
      kind === 'front'
        ? `Módulos front no asignados al grupo: ${ids}`
        : `Módulos backend inexistentes o inactivos: ${ids}`,
    );
  }

  private async persistGrupoFrontCrudChanges(
    manager: EntityManager,
    id: number,
    current: FrontCrudPermission[],
    currentByKey: Map<string, FrontCrudPermission>,
    desired: FrontCrudPermission[],
  ) {
    const desiredByKey = new Map(
      desired.map((row) => [this.frontCrudPermissionKey(row), row]),
    );
    for (const permission of current) {
      if (!desiredByKey.has(this.frontCrudPermissionKey(permission))) {
        await manager.query(
          `DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT = @0 AND IDMOD_FRONT = @1 AND IDMODULO = @2`,
          [id, permission.idModFront, permission.idModulo],
        );
      }
    }
    for (const permission of desired) {
      const previous = currentByKey.get(this.frontCrudPermissionKey(permission));
      if (previous && JSON.stringify(previous) === JSON.stringify(permission))
        continue;
      if (previous) {
        await manager.query(
          `UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_READ = @3, CAN_CREATE = @4, CAN_UPDATE = @5, CAN_DELETE = @6, ACTIVO = @7 WHERE IDGRUPMOD_FRONT = @0 AND IDMOD_FRONT = @1 AND IDMODULO = @2`,
          [
            id,
            permission.idModFront,
            permission.idModulo,
            permission.canRead,
            permission.canCreate,
            permission.canUpdate,
            permission.canDelete,
            permission.activo,
          ],
        );
        continue;
      }
      await manager.query(
        `INSERT INTO dbo.GRUPMOD_FRONT_PERM
           (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO,
            CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO)
         VALUES (@0, @1, @2, @3, @4, @5, @6, @7)`,
        [
          id,
          permission.idModFront,
          permission.idModulo,
          permission.canRead,
          permission.canCreate,
          permission.canUpdate,
          permission.canDelete,
          permission.activo,
        ],
      );
    }
  }

  private frontCrudPermissionKey(
    row: Pick<FrontCrudPermission, 'idModFront' | 'idModulo'>,
  ) {
    return `${row.idModFront}:${row.idModulo}`;
  }

  async getEffectiveCrudPermissions(
    user: { idUsuario?: unknown; sub?: unknown; roleId?: unknown },
    frontModuleCode: string,
    backendModuleCode: string,
    // Conserva la posición del argumento para consumidores con EntityManager.
    _explicitTotalOnly = true,
    manager?: EntityManager,
  ): Promise<EffectiveCrudPermissions> {
    return (
      await this.getEffectiveCrudAuthorization(
        user,
        frontModuleCode,
        backendModuleCode,
        manager,
      )
    ).permissions;
  }

  async getEffectiveCrudAuthorization(
    user: { idUsuario?: unknown; sub?: unknown; roleId?: unknown },
    frontModuleCode: string,
    backendModuleCode: string,
    manager?: EntityManager,
  ): Promise<EffectiveCrudAuthorization> {
    const denied = {
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    };
    const deniedAuthorization = { accesoTotal: false, permissions: denied };
    const userId = parseIdentityNumber(user?.idUsuario ?? user?.sub);
    const roleId = parseIdentityNumber(user?.roleId);
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isSafeInteger(roleId) ||
      roleId < 0
    ) {
      return deniedAuthorization;
    }

    const effective = await this.resolveExplicitFrontGroups(userId, roleId, manager);
    if (effective.accesoTotal) {
      return {
        accesoTotal: true,
        permissions: {
          canRead: true,
          canCreate: true,
          canUpdate: true,
          canDelete: true,
        },
      };
    }
    const groupIds = effective.allowedGroupIds ?? [];
    if (!groupIds.length) return deniedAuthorization;

    // One Front CRUD contract applies to every Backend declared for that Front.
    const mappedBackends = getFrontBackendCandidates(frontModuleCode);
    if (!mappedBackends.length) return deniedAuthorization;
    if (!mappedBackends.some(
      (code) => code.toUpperCase() === backendModuleCode.trim().toUpperCase(),
    )) return deniedAuthorization;
    const backendCodes = mappedBackends;
    const groupParams = groupIds.map((_, index) => `@${index + 1}`).join(', ');
    const backendParams = backendCodes.map((_, index) => `@${groupIds.length + index + 1}`).join(', ');
    const lockHint = manager ? ' WITH (HOLDLOCK)' : '';
    const rows = await (manager ?? this.gfmRepo.manager).query(
      `SELECT MAX(CONVERT(int, p.CAN_READ)) AS canRead,
              MAX(CONVERT(int, p.CAN_CREATE)) AS canCreate,
              MAX(CONVERT(int, p.CAN_UPDATE)) AS canUpdate,
              MAX(CONVERT(int, p.CAN_DELETE)) AS canDelete
       FROM dbo.GRUPMOD_FRONT_PERM p${lockHint}
       INNER JOIN dbo.GRUPMOD_FRONT g${lockHint} ON g.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
       INNER JOIN dbo.GRUPMOD_FRONT_MOD gm${lockHint}
         ON gm.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
        AND gm.IDMOD_FRONT = p.IDMOD_FRONT
       INNER JOIN dbo.MOD_FRONT mf${lockHint} ON mf.IDMOD_FRONT = p.IDMOD_FRONT
       INNER JOIN dbo.MODULO m${lockHint} ON m.IDMODULO = p.IDMODULO
       WHERE p.IDGRUPMOD_FRONT IN (${groupParams})
         AND p.ACTIVO = 1 AND g.ACTIVO = 1 AND mf.ACTIVO = 1 AND m.ACTIVO = 1
         AND UPPER(LTRIM(RTRIM(mf.CODIGO))) = UPPER(LTRIM(RTRIM(@0)))
         AND UPPER(LTRIM(RTRIM(m.CODIGO))) IN (${backendParams})`,
      [frontModuleCode, ...groupIds, ...backendCodes],
    );
    const row = rows[0] ?? {};
    return {
      accesoTotal: false,
      permissions: {
        canRead: Number(row.canRead) === 1,
        canCreate: Number(row.canCreate) === 1,
        canUpdate: Number(row.canUpdate) === 1,
        canDelete: Number(row.canDelete) === 1,
      },
    };
  }

  private normalizeFrontCrudPermissions(
    rows: Array<Partial<FrontCrudPermission>>,
  ) {
    const toBoolean = (value: unknown, field: string) => {
      if (typeof value === 'boolean') return value;
      if (value === 0 || value === 1) return value === 1;
      throw new BadRequestException(`${field} debe ser booleano`);
    };

    return rows
      .map((row) => ({
        idModFront: Number(row.idModFront),
        idModulo: Number(row.idModulo),
        canRead: toBoolean(row.canRead, 'canRead'),
        canCreate: toBoolean(row.canCreate, 'canCreate'),
        canUpdate: toBoolean(row.canUpdate, 'canUpdate'),
        canDelete: toBoolean(row.canDelete, 'canDelete'),
        activo:
          row.activo === undefined ? false : toBoolean(row.activo, 'activo'),
      }))
      .sort((a, b) => a.idModFront - b.idModFront || a.idModulo - b.idModulo);
  }

  // -------- ENROLAMIENTOS FRONT --------
  async getFrontEnrollments(roleId: number, includeInactives = false) {
    const enrolls = await this.rgfRepo.find({ where: { IDROL: roleId } });
    const enrollByGroup = new Map(enrolls.map((e) => [e.IDGRUPMOD_FRONT, e]));
    return this.buildFrontEnrollmentItems(includeInactives, (groupId) =>
      enrollByGroup.get(groupId),
    );
  }

  async setFrontEnrollment(roleId: number, dto: AssignFrontGroupToRoleDto) {
    const groupId = Number(dto.idGrupmodFront);
    await this.ensureFrontGroupExists(groupId);

    const payload: Partial<RolGrupmodFrontEntity> = {
      IDROL: roleId,
      IDGRUPMOD_FRONT: groupId,
      ACTIVO: dto.activo ?? true,
      FCNR: new Date(),
    };

    const existing = await this.rgfRepo.findOne({
      where: { IDROL: roleId, IDGRUPMOD_FRONT: groupId },
    });

    if (existing) {
      const updated = this.rgfRepo.merge(existing, payload);
      return this.rgfRepo.save(updated);
    }

    return this.rgfRepo.save(this.rgfRepo.create(payload));
  }

  // -------- ENROLAMIENTOS FRONT USUARIO --------
  async getFrontUserEnrollments(userId: number, includeInactives = false) {
    await this.ensureUserExists(userId);
    const enrolls = await this.ugfRepo.find({ where: { IDUSUARIO: userId } });
    const enrollByGroup = new Map(enrolls.map((e) => [e.IDGRUPMOD_FRONT, e]));
    return this.buildFrontEnrollmentItems(includeInactives, (groupId) =>
      enrollByGroup.get(groupId),
    );
  }

  async setFrontUserEnrollment(userId: number, dto: AssignFrontGroupToUserDto) {
    await this.ensureUserExists(userId);
    const groupId = Number(dto.idGrupmodFront);
    await this.ensureFrontGroupExists(groupId);

    const payload: Partial<UsrGrupmodFrontEntity> = {
      IDUSUARIO: userId,
      IDGRUPMOD_FRONT: groupId,
      ACTIVO: dto.activo ?? true,
      FCNR: new Date(),
    };

    const existing = await this.ugfRepo.findOne({
      where: { IDUSUARIO: userId, IDGRUPMOD_FRONT: groupId },
    });

    if (existing) {
      const updated = this.ugfRepo.merge(existing, payload);
      return this.ugfRepo.save(updated);
    }

    return this.ugfRepo.save(this.ugfRepo.create(payload));
  }

  // -------- FRONT MENU --------
  async getFrontMenu(userId: number, roleId: number) {
    const resolved = await this.resolveExplicitFrontGroups(userId, roleId);
    if (resolved.accesoTotal) {
      return this.frontMenuItems(
        await this.modFrontRepo.find({ where: { ACTIVO: true } }),
      );
    }
    if (!resolved.allowedGroupIds?.length) return [];

    const rel = await this.gfmRepo
      .createQueryBuilder('gfm')
      .leftJoinAndSelect('gfm.GRUPO', 'grupo')
      .leftJoinAndSelect('gfm.MODULO', 'mod')
      .where('grupo.ACTIVO = 1')
      .andWhere('mod.ACTIVO = 1')
      .andWhere('gfm.IDGRUPMOD_FRONT IN (:...ids)', {
        ids: resolved.allowedGroupIds,
      })
      .getMany();

    const byId = new Map<number, ModFrontEntity>();
    for (const r of rel) {
      if (r.MODULO) byId.set(r.MODULO.IDMOD_FRONT, r.MODULO);
    }

    return this.frontMenuItems([...byId.values()]);
  }

  private frontMenuItems(modules: ModFrontEntity[]) {
    return modules
      .map((m) => ({
        codigo: m.CODIGO,
        nombre: m.NOMBRE,
        depto: m.DEPTO ?? null,
      }))
      .sort((a, b) => {
        const depto = (a.depto ?? '').trim().localeCompare((b.depto ?? '').trim());
        return depto || a.nombre.localeCompare(b.nombre);
      });
  }

  private async buildFrontEnrollmentItems(
    includeInactives: boolean,
    findEnrollment: (groupId: number) => { ACTIVO: boolean } | undefined,
  ) {
    const grupos = await this.grupFrontRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
      order: { NOMBRE: 'ASC' },
    });

    const modulos = await this.modFrontRepo.find({
      where: includeInactives ? undefined : { ACTIVO: true },
    });

    const rel = grupos.length
      ? await this.gfmRepo.find({
          where: { IDGRUPMOD_FRONT: In(grupos.map((g) => g.IDGRUPMOD_FRONT)) },
        })
      : [];

    const modsById = new Map(modulos.map((m) => [m.IDMOD_FRONT, m]));
    const modsByGroup = new Map<number, ModFrontEntity[]>();

    for (const g of grupos) modsByGroup.set(g.IDGRUPMOD_FRONT, []);
    for (const r of rel) {
      const mod = modsById.get(r.IDMOD_FRONT);
      const list = modsByGroup.get(r.IDGRUPMOD_FRONT);
      if (!mod || !list) continue;
      list.push(mod);
    }

    const items = grupos.map((g) => {
      const enr = findEnrollment(g.IDGRUPMOD_FRONT);
      const modList = (modsByGroup.get(g.IDGRUPMOD_FRONT) ?? [])
        .map((m) => ({
          idModFront: m.IDMOD_FRONT,
          codigo: m.CODIGO,
          nombre: m.NOMBRE,
          depto: m.DEPTO ?? null,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre));

      return {
        idGrupmodFront: g.IDGRUPMOD_FRONT,
        grupoNombre: g.NOMBRE,
        activo: enr ? !!enr.ACTIVO : false,
        mods: modList,
      };
    });

    const totalEnroll = findEnrollment(0);
    items.unshift({
      idGrupmodFront: 0,
      grupoNombre: 'ACCESO_TOTAL',
      activo: totalEnroll ? !!totalEnroll.ACTIVO : false,
      mods: [],
    });

    return items;
  }

  private async ensureFrontGroupExists(groupId: number) {
    if (groupId === 0) return;
    const group = await this.grupFrontRepo.findOne({
      where: { IDGRUPMOD_FRONT: groupId },
    });
    if (!group)
      throw new NotFoundException(`GRUPMOD_FRONT ${groupId} no existe`);
  }

  private async ensureUserExists(userId: number) {
    const exists = await this.userRepo.exist({ where: { IDUSUARIO: userId } });
    if (!exists) throw new NotFoundException(`USUARIO ${userId} no existe`);
  }

  async hasExplicitFrontTotal(
    userId: number,
    roleId: number,
  ): Promise<boolean> {
    const assignments = await this.getEffectiveFrontAssignments(userId, roleId);
    return assignments.some((assignment) => assignment.IDGRUPMOD_FRONT === 0);
  }

  async getUserBranchScope(
    user: { sub?: unknown; roleId?: unknown; username?: unknown },
    moduleCode: string,
  ): Promise<{ accesoTotal: boolean; sucursales: string[] }> {
    const userId = parseIdentityNumber(user?.sub);
    const roleId = parseIdentityNumber(user?.roleId);
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isSafeInteger(roleId) ||
      roleId < 0
    ) {
      return { accesoTotal: false, sucursales: [] };
    }

    const accesoTotal = await this.hasExplicitFrontTotal(userId, roleId);
    if (accesoTotal) return { accesoTotal: true, sucursales: [] };

    const username =
      typeof user.username === 'string' ? user.username.trim() : '';
    const modulo =
      typeof moduleCode === 'string' ? moduleCode.trim().toUpperCase() : '';
    if (!username || !modulo) return { accesoTotal: false, sucursales: [] };

    const rows = await this.gfmRepo.manager.query(
      `SELECT DISTINCT LTRIM(RTRIM(SUC)) AS SUC
       FROM dbo.USR_MOD_SUC
       WHERE ACTIVO = 1
         AND UPPER(LTRIM(RTRIM(MODULO))) = UPPER(LTRIM(RTRIM(@0)))
         AND UPPER(LTRIM(RTRIM(USUARIO))) = UPPER(LTRIM(RTRIM(@1)))
         AND LTRIM(RTRIM(ISNULL(SUC, ''))) <> ''`,
      [modulo, username],
    );
    const sucursales = Array.from(
      new Set<string>(
        (rows as Array<{ SUC?: unknown }>).flatMap((row) =>
          typeof row.SUC === 'string' && row.SUC.trim() ? [row.SUC.trim()] : [],
        ),
      ),
    ).sort();
    return { accesoTotal: false, sucursales };
  }

  private async resolveExplicitFrontGroups(
    userId: number,
    roleId: number,
    manager?: EntityManager,
  ) {
    const assignments = await this.getEffectiveFrontAssignments(
      userId,
      roleId,
      manager,
    );
    const accesoTotal = assignments.some((item) => item.IDGRUPMOD_FRONT === 0);
    return {
      accesoTotal,
      allowedGroupIds: accesoTotal
        ? null
        : [...new Set(assignments.map((item) => item.IDGRUPMOD_FRONT))],
    };
  }

  private async getEffectiveFrontAssignments(
    userId: number,
    roleId: number,
    manager?: EntityManager,
  ) {
    if (manager) {
      const userAssigns = (await manager.query(
        `SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WITH (HOLDLOCK)
         WHERE IDUSUARIO = @0 AND ACTIVO = 1`,
        [userId],
      )) as Array<{ IDGRUPMOD_FRONT: number }>;
      const sourceAssigns = userAssigns.length
        ? userAssigns
        : ((await manager.query(
            `SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WITH (HOLDLOCK)
             WHERE IDROL = @0 AND ACTIVO = 1`,
            [roleId],
          )) as Array<{ IDGRUPMOD_FRONT: number }>);
      return sourceAssigns.map(({ IDGRUPMOD_FRONT }) => ({
        IDGRUPMOD_FRONT: Number(IDGRUPMOD_FRONT),
      }));
    }

    const userAssigns = await this.ugfRepo.find({
      where: { IDUSUARIO: userId, ACTIVO: true },
    });
    const sourceAssigns =
      userAssigns.length > 0
        ? userAssigns
        : await this.rgfRepo.find({
            where: { IDROL: roleId, ACTIVO: true },
          });

    return sourceAssigns;
  }
}
