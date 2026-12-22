import { ForbiddenException } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';
import { businessSqlDate } from '../../common/time/fecha-negocio';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { PvCtrFolFormEntity } from './pvctrfolform.entity';
import { CreatePvCtrFolFormDto } from './dto/create-pvctrfolform.dto';
import { UpdatePvCtrFolFormDto } from './dto/update-pvctrfolform.dto';

@Injectable()
export class PvCtrFolFormService {
  constructor(
    @InjectRepository(PvCtrFolFormEntity)
    private readonly repo: Repository<PvCtrFolFormEntity>,
    private readonly access: AccessService,
  ) {}

  private scope(user: JwtPayload, action: Parameters<typeof alcancePv>[3]) {
    return alcancePv(
      this.access,
      user,
      'pvctrfolform',
      action,
      user?.username?.trim() ?? '',
    );
  }

  async findAll(user: JwtPayload) {
    const scope = await this.scope(user, 'canRead');
    if (scope.accesoTotal) return this.repo.find({ order: { IDF: 'ASC' } });
    const slots = scope.sucursales.map((_, i) => '@' + i).join(',');
    return this.repo.query(
      `SELECT d.* FROM dbo.PV_CTR_FOL_FORM d
      INNER JOIN dbo.PV_CTR_FOL_ASVR f ON f.IDFOL=d.IDFOL
      WHERE f.SUC IN (${slots}) ORDER BY d.IDF ASC`,
      scope.sucursales,
    );
  }

  private async parent(
    repo: Repository<PvCtrFolFormEntity>,
    scope: Awaited<ReturnType<typeof alcancePv>>,
    idfol: string | null | undefined,
    write: boolean,
  ) {
    if (scope.accesoTotal && !write) return;
    const rows = idfol?.trim()
      ? await repo.query(
          'SELECT SUC,ESTA,AUT FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@0',
          [idfol],
        )
      : [];
    const row = rows[0];
    const suc = String(row?.SUC ?? '')
      .trim()
      .toUpperCase();
    if (
      rows.length !== 1 ||
      (!scope.accesoTotal && !scope.sucursales.includes(suc))
    )
      throw new ForbiddenException('Folio fuera del alcance de sucursal');
    if (
      write &&
      (!['PENDIENTE', 'EDITANDO'].includes(
        String(row.ESTA).trim().toUpperCase(),
      ) ||
        !['CA', 'CP', 'VF'].includes(String(row.AUT).trim().toUpperCase()))
    )
      throw new ForbiddenException('Cotización no editable');
  }

  private async payment(
    repo: Repository<PvCtrFolFormEntity>,
    idf: string,
    scope: Awaited<ReturnType<typeof alcancePv>>,
    write: boolean,
  ) {
    const row = await repo.findOne({ where: { IDF: idf } });
    if (!row) throw new NotFoundException(`PV_CTR_FOL_FORM ${idf} no existe`);
    await this.parent(repo, scope, row.IDFOL, write);
    return row;
  }

  async findOne(idf: string, user: JwtPayload) {
    return this.payment(
      this.repo,
      idf,
      await this.scope(user, 'canRead'),
      false,
    );
  }

  async create(dto: CreatePvCtrFolFormDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canCreate');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrFolFormEntity);
      await this.parent(repo, scope, dto.IDFOL, true);
      const exists = await repo.exist({ where: { IDF: dto.IDF } });
      if (exists) throw new ConflictException(`IDF ${dto.IDF} ya existe`);

      const entity = repo.create({
        IDF: dto.IDF,
        IDFOL: dto.IDFOL ?? null,
        FCN: dto.FCN ? businessSqlDate(dto.FCN) : null,
        FORM: dto.FORM ?? null,
        IMPA: dto.IMPA ?? null,
        IMPP: dto.IMPP ?? null,
        IMPC: dto.IMPC ?? null,
        IMPD: dto.IMPD ?? null,
        AUT: dto.AUT ?? null,
        ESTA: dto.ESTA ?? null,
        ESTAF: dto.ESTAF ?? null,
      });

      await repo.insert(entity);
      return entity;
    });
  }

  async update(idf: string, dto: UpdatePvCtrFolFormDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canUpdate');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrFolFormEntity);
      const row = await this.payment(repo, idf, scope, true);
      if (dto.IDFOL !== undefined && dto.IDFOL !== row.IDFOL)
        throw new ForbiddenException(
          'No se permite trasladar pagos entre folios',
        );

      const partial: Partial<PvCtrFolFormEntity> = {};
      if (dto.IDFOL !== undefined) partial.IDFOL = dto.IDFOL ?? null;
      if (dto.FCN !== undefined)
        partial.FCN = dto.FCN ? businessSqlDate(dto.FCN) : null;
      if (dto.FORM !== undefined) partial.FORM = dto.FORM ?? null;
      if (dto.IMPA !== undefined) partial.IMPA = dto.IMPA ?? null;
      if (dto.IMPP !== undefined) partial.IMPP = dto.IMPP ?? null;
      if (dto.IMPC !== undefined) partial.IMPC = dto.IMPC ?? null;
      if (dto.IMPD !== undefined) partial.IMPD = dto.IMPD ?? null;
      if (dto.AUT !== undefined) partial.AUT = dto.AUT ?? null;
      if (dto.ESTA !== undefined) partial.ESTA = dto.ESTA ?? null;
      if (dto.ESTAF !== undefined) partial.ESTAF = dto.ESTAF ?? null;

      const updated = repo.merge(row, partial);
      return repo.save(updated);
    });
  }

  async remove(idf: string, user: JwtPayload) {
    const scope = await this.scope(user, 'canDelete');
    return this.repo.manager.transaction('SERIALIZABLE', async (manager) => {
      const repo = manager.getRepository(PvCtrFolFormEntity);
      const row = await this.payment(repo, idf, scope, true);
      try {
        await repo.remove(row);
      } catch (err) {
        if (err instanceof QueryFailedError) {
          throw new ConflictException(
            `No se puede eliminar PV_CTR_FOL_FORM ${idf} porque está referenciado por otros registros.`,
          );
        }
        throw err;
      }
      return { deleted: true, IDF: idf };
    });
  }
}
