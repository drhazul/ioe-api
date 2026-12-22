import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { CatCtasEntity } from './cat-ctas.entity';
import { CreateCatCtaDto } from './dto/create-cat-cta.dto';
import { UpdateCatCtaDto } from './dto/update-cat-cta.dto';
@Injectable()
export class CatCtasService {
  constructor(
    @InjectRepository(CatCtasEntity)
    private readonly repo: Repository<CatCtasEntity>,
  ) {}

  private normalizeText(value?: string | null) {
    if (value == null) return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  }

  private normalizePagination(page?: string, limit?: string) {
    const pageNum = Number(page ?? 1);
    const limitNum = Number(limit ?? 50);
    const safePage =
      Number.isFinite(pageNum) && pageNum > 0 ? Math.floor(pageNum) : 1;
    const safeLimit =
      Number.isFinite(limitNum) && limitNum > 0
        ? Math.min(Math.floor(limitNum), 200)
        : 50;
    return {
      page: safePage,
      limit: safeLimit,
      skip: (safePage - 1) * safeLimit,
    };
  }

  async findAll(
    query?: { search?: string; suc?: string; page?: string; limit?: string },
  ) {
    const search = this.normalizeText(query?.search);
    const suc = this.normalizeText(query?.suc);
    const { page, limit, skip } = this.normalizePagination(
      query?.page,
      query?.limit,
    );

    const qb = this.repo.createQueryBuilder('cat');

    if (search) {
      qb.andWhere(
        '(cat.CTA LIKE :search OR cat.DCTA LIKE :search OR cat.RELACION LIKE :search)',
        {
          search: `%${search}%`,
        },
      );
    }

    if (suc) qb.andWhere('cat.SUC = :suc', { suc });

    const [items, total] = await qb
      .orderBy('cat.CTA', 'ASC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return { items, total, page, limit };
  }

  async findOne(cta: string) {
    const key = this.normalizeText(cta);
    if (!key) throw new NotFoundException('CTA no especificada');

    const qb = this.repo
      .createQueryBuilder('cat')
      .where('cat.CTA = :cta', { cta: key });
    const row = await qb.getOne();
    if (!row) throw new NotFoundException(`DAT_CAT_CTAS ${key} no existe`);
    return row;
  }

  async create(dto: CreateCatCtaDto) {
    const cta = this.normalizeText(dto.CTA);
    if (!cta) throw new BadRequestException('CTA es requerida');

    const exists = await this.repo.exist({ where: { CTA: cta } });
    if (exists) throw new ConflictException(`CTA ${cta} ya existe`);

    const entity = this.repo.create({
      CTA: cta,
      DCTA: this.normalizeText(dto.DCTA),
      RELACION: this.normalizeText(dto.RELACION),
      SUC: this.normalizeText(dto.SUC),
    });

    return this.repo.save(entity);
  }

  async update(cta: string, dto: UpdateCatCtaDto) {
    const row = await this.findOne(cta);

    const partial: Partial<CatCtasEntity> = {};

    if (dto.DCTA !== undefined) {
      partial.DCTA = this.normalizeText(dto.DCTA);
    }
    if (dto.RELACION !== undefined) {
      partial.RELACION = this.normalizeText(dto.RELACION);
    }

    if (dto.SUC !== undefined) {
      partial.SUC = this.normalizeText(dto.SUC);
    }

    const updated = this.repo.merge(row, partial);
    return this.repo.save(updated);
  }

  async remove(cta: string) {
    const row = await this.findOne(cta);
    try {
      await this.repo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar la cuenta ${row.CTA} porque esta referenciada por otros registros.`,
        );
      }
      throw err;
    }
    return { deleted: true, CTA: row.CTA };
  }
}
