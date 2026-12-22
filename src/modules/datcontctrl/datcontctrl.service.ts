import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { DatContCtrlEntity } from './datcontctrl.entity';
import { DatDetSvrEntity } from '../datdetsvr/datdetsvr.entity';
import { CreateDatContCtrlDto } from './dto/create-datcontctrl.dto';
import { UpdateDatContCtrlDto } from './dto/update-datcontctrl.dto';
import { businessSqlDate } from '../../common/time/fecha-negocio';
import { ForbiddenException } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';

@Injectable()
export class DatContCtrlService {
  constructor(
    @InjectRepository(DatContCtrlEntity)
    private readonly repo: Repository<DatContCtrlEntity>,
    @InjectRepository(DatDetSvrEntity)
    private readonly detRepo: Repository<DatDetSvrEntity>,
    private readonly access: AccessService,
  ) {}

  async findAll(user: JwtPayload) {
    const scope = await this.access.getUserBranchScope(user, 'DAT_JAA_ALM');
    if (scope.accesoTotal) return this.repo.find({ order: { TOKENREG: 'ASC' } });
    if (!scope.sucursales.length) return [];
    return this.repo
      .createQueryBuilder('ctrl')
      .where('ctrl.SUC IN (:...sucursales)', { sucursales: scope.sucursales })
      .orderBy('ctrl.TOKENREG', 'ASC')
      .getMany();
  }

  async findOne(tokenreg: string, user: JwtPayload) {
    const row = await this.repo.findOne({ where: { TOKENREG: tokenreg } });
    if (!row)
      throw new NotFoundException(`DAT_CONT_CTRL ${tokenreg} no existe`);
    await this.assertSucursalAccess(user, row.SUC);
    return row;
  }

  async create(dto: CreateDatContCtrlDto, user: JwtPayload) {
    await this.assertSucursalAccess(user, dto.SUC);
    const exists = await this.repo.exist({ where: { TOKENREG: dto.TOKENREG } });
    if (exists)
      throw new ConflictException(`DAT_CONT_CTRL ${dto.TOKENREG} ya existe`);

    const entity = this.repo.create({
      TOKENREG: dto.TOKENREG,
      CONT: dto.CONT ?? null,
      FCNC: dto.FCNC ? businessSqlDate(dto.FCNC) : null,
      ESTA: dto.ESTA ?? null,
      SUC: dto.SUC ?? null,
      FCNAJ: dto.FCNAJ ? businessSqlDate(dto.FCNAJ) : null,
      ARTAJ: dto.ARTAJ ?? null,
      ARTCONT: dto.ARTCONT ?? null,
      TIPOCONT: dto.TIPOCONT ?? null,
      CREADO: dto.CREADO ? new Date(dto.CREADO) : null,
      CREADO_POR: dto.CREADO_POR ?? null,
      MODIFICADO_POR: dto.MODIFICADO_POR ?? null,
    });

    return this.repo.save(entity);
  }

  async update(tokenreg: string, dto: UpdateDatContCtrlDto, user: JwtPayload) {
    const row = await this.findOne(tokenreg, user);
    if (dto.SUC !== undefined) await this.assertSucursalAccess(user, dto.SUC);

    const partial: Partial<DatContCtrlEntity> = {};

    if (dto.CONT !== undefined) {
      partial.CONT = dto.CONT ?? null;
    }

    if (dto.FCNC !== undefined) {
      partial.FCNC = dto.FCNC ? businessSqlDate(dto.FCNC) : null;
    }

    if (dto.ESTA !== undefined) {
      partial.ESTA = dto.ESTA ?? null;
    }

    if (dto.SUC !== undefined) {
      partial.SUC = dto.SUC ?? null;
    }

    if (dto.FCNAJ !== undefined) {
      partial.FCNAJ = dto.FCNAJ ? businessSqlDate(dto.FCNAJ) : null;
    }

    if (dto.ARTAJ !== undefined) {
      partial.ARTAJ = dto.ARTAJ ?? null;
    }

    if (dto.ARTCONT !== undefined) {
      partial.ARTCONT = dto.ARTCONT ?? null;
    }

    if (dto.TIPOCONT !== undefined) {
      partial.TIPOCONT = dto.TIPOCONT ?? null;
    }

    if (dto.CREADO !== undefined) {
      partial.CREADO = dto.CREADO ? new Date(dto.CREADO) : null;
    }

    if (dto.CREADO_POR !== undefined) {
      partial.CREADO_POR = dto.CREADO_POR ?? null;
    }

    if (dto.MODIFICADO_POR !== undefined) {
      partial.MODIFICADO_POR = dto.MODIFICADO_POR ?? null;
    }

    const updated = this.repo.merge(row, partial);
    return this.repo.save(updated);
  }

  async remove(tokenreg: string, user: JwtPayload) {
    const scope = await this.access.getUserBranchScope(user, 'DAT_JAA_ALM');
    try {
      await this.repo.manager.transaction(async (manager) => {
        const row = await manager.findOne(DatContCtrlEntity, {
          where: { TOKENREG: tokenreg }, lock: { mode: 'pessimistic_write' },
        });
        if (!row) throw new NotFoundException(`DAT_CONT_CTRL ${tokenreg} no existe`);
        this.assertSucursalInScope(row.SUC, scope);
        const cont = (row.CONT ?? '').trim();
        const suc = (row.SUC ?? '').trim();
        if (cont && !suc) throw new ConflictException('No se puede eliminar un conteo sin sucursal');
        if (cont) await manager.delete(DatDetSvrEntity, { CONT: cont, SUC: suc });
        await manager.remove(DatContCtrlEntity, row);
      });
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar el registro ${tokenreg} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }
    return { deleted: true, TOKENREG: tokenreg };
  }

  private async assertSucursalAccess(user: JwtPayload, sucursal?: string | null) {
    const scope = await this.access.getUserBranchScope(user, 'DAT_JAA_ALM');
    this.assertSucursalInScope(sucursal, scope);
  }

  private assertSucursalInScope(
    sucursal: string | null | undefined,
    scope: { accesoTotal: boolean; sucursales: string[] },
  ) {
    const suc = sucursal?.trim().toUpperCase() ?? '';
    if (!suc) throw new ForbiddenException('Registro sin sucursal autorizable');
    if (!scope.accesoTotal && !scope.sucursales.some((item) => item.toUpperCase() === suc)) {
      throw new ForbiddenException(`Sin acceso a sucursal ${suc}`);
    }
  }
}
