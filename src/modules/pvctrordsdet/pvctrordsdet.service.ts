import { ForbiddenException } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { PvCtrOrdsDetEntity } from './pvctrordsdet.entity';
import { CreatePvCtrOrdsDetDto } from './dto/create-pvctrordsdet.dto';
import { UpdatePvCtrOrdsDetDto } from './dto/update-pvctrordsdet.dto';

@Injectable()
export class PvCtrOrdsDetService {
  constructor(
    @InjectRepository(PvCtrOrdsDetEntity)
    private readonly repo: Repository<PvCtrOrdsDetEntity>,
    private readonly access: AccessService,
  ) {}

  private scope(user: JwtPayload, action: Parameters<typeof alcancePv>[3]) {
    return alcancePv(
      this.access,
      user,
      'pvctrordsdet',
      action,
      user?.username?.trim() ?? '',
    );
  }

  async findAll(user: JwtPayload) {
    const scope = await this.scope(user, 'canRead');
    if (scope.accesoTotal) return this.repo.find({ order: { IORDP: 'ASC' } });
    const slots = scope.sucursales.map((_, i) => '@' + i).join(',');
    return this.repo.query(
      `SELECT d.* FROM dbo.PV_CTR_ORDS_DET d
      INNER JOIN dbo.PV_CTR_ORDS o ON o.IORD=d.IORD
      LEFT JOIN dbo.PV_CTR_FOL_ASVR f ON f.IDFOL=o.IDFOL
      WHERE COALESCE(NULLIF(LTRIM(RTRIM(o.SUC)),''),f.SUC) IN (${slots})
      AND (NULLIF(LTRIM(RTRIM(f.SUC)),'') IS NULL OR f.SUC IN (${slots}))
      ORDER BY d.IORDP ASC`,
      scope.sucursales,
    );
  }

  private async parent(
    repo: Repository<PvCtrOrdsDetEntity>,
    scope: Awaited<ReturnType<typeof alcancePv>>,
    iord: string | null | undefined,
    write: boolean,
  ) {
    if (scope.accesoTotal && !write) return;
    const rows = iord?.trim()
      ? await repo.query(
          `SELECT o.SUC,f.SUC AS folioSuc,f.ESTA,f.AUT
      FROM dbo.PV_CTR_ORDS o LEFT JOIN dbo.PV_CTR_FOL_ASVR f ON f.IDFOL=o.IDFOL
      WHERE o.IORD=@0`,
          [iord],
        )
      : [];
    const row = rows[0];
    const folio = String(row?.folioSuc ?? '')
      .trim()
      .toUpperCase();
    const suc =
      String(row?.SUC ?? '')
        .trim()
        .toUpperCase() || folio;
    if (
      rows.length !== 1 ||
      (!scope.accesoTotal &&
        (!scope.sucursales.includes(suc) ||
          (folio && !scope.sucursales.includes(folio))))
    )
      throw new ForbiddenException('Orden fuera del alcance de sucursal');
    if (
      write &&
      (!['PENDIENTE', 'EDITANDO'].includes(
        String(row.ESTA).trim().toUpperCase(),
      ) ||
        !['CA', 'CP', 'VF'].includes(String(row.AUT).trim().toUpperCase()))
    )
      throw new ForbiddenException('Cotización no editable');
  }

  private async detail(
    repo: Repository<PvCtrOrdsDetEntity>,
    iordp: string,
    scope: Awaited<ReturnType<typeof alcancePv>>,
    write: boolean,
  ) {
    const row = await repo.findOne({ where: { IORDP: iordp } });
    if (!row) throw new NotFoundException(`PV_CTR_ORDS_DET ${iordp} no existe`);
    await this.parent(repo, scope, row.IORD, write);
    return row;
  }

  async findOne(iordp: string, user: JwtPayload) {
    return this.detail(
      this.repo,
      iordp,
      await this.scope(user, 'canRead'),
      false,
    );
  }

  async create(dto: CreatePvCtrOrdsDetDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canCreate');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrOrdsDetEntity);
      await this.parent(repo, scope, dto.IORD, true);
      const exists = await repo.exist({ where: { IORDP: dto.IORDP } });
      if (exists) throw new ConflictException(`IORDP ${dto.IORDP} ya existe`);

      const entity = repo.create({
        IORDP: dto.IORDP,
        IORD: dto.IORD ?? null,
        ART: dto.ART ?? null,
        JOB: dto.JOB ?? null,
        ESF: dto.ESF ?? null,
        CIL: dto.CIL ?? null,
        EJE: dto.EJE ?? null,
      });

      await repo.insert(entity);
      return entity;
    });
  }

  async update(iordp: string, dto: UpdatePvCtrOrdsDetDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canUpdate');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrOrdsDetEntity);
      const row = await this.detail(repo, iordp, scope, true);
      if (dto.IORD !== undefined && dto.IORD !== row.IORD)
        await this.parent(repo, scope, dto.IORD, true);

      const partial: Partial<PvCtrOrdsDetEntity> = {};
      if (dto.IORD !== undefined) partial.IORD = dto.IORD ?? null;
      if (dto.ART !== undefined) partial.ART = dto.ART ?? null;
      if (dto.JOB !== undefined) partial.JOB = dto.JOB ?? null;
      if (dto.ESF !== undefined) partial.ESF = dto.ESF ?? null;
      if (dto.CIL !== undefined) partial.CIL = dto.CIL ?? null;
      if (dto.EJE !== undefined) partial.EJE = dto.EJE ?? null;

      const updated = repo.merge(row, partial);
      return repo.save(updated);
    });
  }

  async remove(iordp: string, user: JwtPayload) {
    const scope = await this.scope(user, 'canDelete');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrOrdsDetEntity);
      const row = await this.detail(repo, iordp, scope, true);
      try {
        await repo.remove(row);
      } catch (err) {
        if (err instanceof QueryFailedError) {
          throw new ConflictException(
            `No se puede eliminar PV_CTR_ORDS_DET ${iordp} porque está referenciado por otros registros.`,
          );
        }
        throw err;
      }
      return { deleted: true, IORDP: iordp };
    });
  }
}
