import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AccessService } from '../access/access.service';
import { AuditLogEntity } from '../audit/audit-log.entity';
import type { JwtPayload } from '../auth/jwt.strategy';
import { assertTraspasosBranchScope } from './jrq-branch-scope';
import { resolveJrqAuthorization } from './jrq-front';
import { isInsumosFrontCode } from '../access/front-backend-catalog';
import { parseSheet, Sheet, sheetFor, Values, workbook } from './jrq-excel';

@Injectable()
export class JrqService {
  constructor(
    private readonly db: DataSource,
    private readonly access: AccessService,
  ) {}
  private async flags(
    user: JwtPayload,
    manager?: EntityManager,
    frontCode = 'DAT_JAA_CAT',
  ) {
    const { front, permissions: flags } = await resolveJrqAuthorization(
      user,
      frontCode,
      this.access,
      manager,
    );
    if (!flags.canRead)
      throw new ForbiddenException('Sin lectura de jerarquias');
    if (front === 'DAT_JAA_TRAS' || isInsumosFrontCode(front)) {
      await assertTraspasosBranchScope(user, this.access, this.db, front);
    }
    return flags;
  }
  async list(
    user: JwtPayload,
    raw: string,
    pageRaw = '1',
    search = '',
    parent = '',
    frontCode = 'DAT_JAA_CAT',
    ancestorLevel = '',
    ancestor = '',
  ) {
    await this.flags(user, undefined, frontCode);
    const s = sheetFor(raw),
      page = Number(pageRaw);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 40000000 ||
      typeof search !== 'string' ||
      typeof parent !== 'string'
    )
      throw new BadRequestException('Filtros invalidos');
    const qb = this.db.getRepository(s.entity).createQueryBuilder('j');
    if (search.trim())
      qb.where(
        '(' +
          s.fields
            .map((f, i) => {
              // SQL Server's default float conversion uses scientific notation for long keys.
              if (i === 1 || f === 'GUIA') return `CHARINDEX(:term,j.${f})>0`;
              return `(j.${f}=TRY_CONVERT(float,:term) OR CHARINDEX(:term,
                CASE WHEN j.${f}=FLOOR(j.${f}) THEN CONVERT(nvarchar(255),TRY_CONVERT(decimal(38,0),j.${f}))
                ELSE CONVERT(nvarchar(255),j.${f},3) END)>0)`;
            })
            .join(' OR ') +
          ')',
        { term: search.trim() },
      );
    if (parent.trim()) {
      if (!s.fields[2] || !Number.isFinite(Number(parent)))
        throw new BadRequestException('Padre invalido');
      qb.andWhere('j.' + s.fields[2] + ' = :parent', {
        parent: Number(parent),
      });
    }
    if (ancestorLevel || ancestor) {
      const levels = [
        { table: 'JRQ_DEPA', key: 'DEPA' },
        { table: 'JRQ_SUBD', key: 'SUBD' },
        { table: 'JRQ_CLAS', key: 'CLAS' },
        { table: 'JRQ_SCLA', key: 'SCLA' },
        { table: 'JRQ_SCLA2', key: 'SCLA2' },
        { table: 'JRQ_GUIA', key: 'GUIA' },
      ];
      const target = levels.findIndex((level) => level.table === s.name);
      const source = levels.findIndex((level) => level.key === ancestorLevel);
      if (source < 0 || source >= target || !ancestor.trim() || !Number.isFinite(Number(ancestor)))
        throw new BadRequestException('Jerarquia superior invalida');
      let predicate = `j.${levels[target - 1].key} = :ancestor`;
      if (target - source > 1) {
        let sub = `SELECT h${source + 1}.${levels[source + 1].key} FROM dbo.${levels[source + 1].table} h${source + 1} WHERE h${source + 1}.${levels[source].key} = :ancestor`;
        for (let i = source + 2; i < target; i++)
          sub = `SELECT h${i}.${levels[i].key} FROM dbo.${levels[i].table} h${i} WHERE h${i}.${levels[i - 1].key} IN (${sub})`;
        predicate = `j.${levels[target - 1].key} IN (${sub})`;
      }
      qb.andWhere(predicate, { ancestor: Number(ancestor) });
    }
    const [items, total] = await qb
      .orderBy('j.' + s.fields[0])
      .skip((page - 1) * 50)
      .take(50)
      .getManyAndCount();
    return { items, total, page, pageSize: 50 };
  }
  async download(
    user: JwtPayload,
    template: boolean,
    frontCode = 'DAT_JAA_CAT',
  ) {
    await this.flags(user, undefined, frontCode);
    if (template) return workbook();
    return workbook(
      async (s) =>
        this.db
          .getRepository(s.entity)
          .createQueryBuilder('j')
          .orderBy('j.' + s.fields[0])
          .getMany() as unknown as Values[],
    );
  }
  private async compare(
    manager: EntityManager,
    s: Sheet,
    rows: ReturnType<typeof parseSheet>,
    lock: boolean,
  ) {
    const [key] = s.fields;
    const type = key === 'GUIA' ? 'nvarchar(255)' : 'float';
    const input = rows
      .filter((r) => r.values[key] != null)
      .map((r) => ({ fila: r.fila, k: r.values[key] }));
    const hits = (await manager.query(
      `SELECT x.fila, COUNT(*) OVER(PARTITION BY x.k) AS copies, j.*
       FROM OPENJSON(@0) WITH (fila int, k ${type}) x
       LEFT JOIN dbo.${s.name} j ${lock ? 'WITH (UPDLOCK,HOLDLOCK)' : ''} ON j.${key}=x.k`,
      [JSON.stringify(input)],
    )) as Array<Values & { fila: number; copies: number }>;
    const byRow = new Map(hits.map((h) => [h.fila, h]));
    return rows.map(({ fila, values, error }) => {
      const hit = byRow.get(fila);
      const antes =
        hit && hit[key] != null
          ? Object.fromEntries(s.fields.map((f) => [f, hit[f]]))
          : null;
      if (hit && hit.copies > 1) error = 'Clave duplicada en la hoja';
      const despues = { ...values };
      if (antes) despues[key] = antes[key];
      const accion = error
        ? 'error'
        : !antes
          ? 'alta'
          : s.fields.some((f) => antes[f] !== despues[f])
            ? 'actualizacion'
            : 'sin_cambio';
      return { fila, clave: values[key], accion, antes, despues, error };
    });
  }
  async process(
    user: JwtPayload,
    raw: string,
    file: Express.Multer.File,
    apply: boolean,
    frontCode: string,
    token?: string,
  ) {
    await this.flags(user, undefined, frontCode);
    const s = sheetFor(raw);
    const source = parseSheet(file, s);
    const run = async (manager: EntityManager) => {
      const rows = await this.compare(manager, s, source, apply);
      const hash = createHash('sha256')
        .update(JSON.stringify([user.sub, s.name, rows]))
        .digest('hex');
      if (!apply) return { rows, token: hash, aplicado: false };
      if (rows.some((r) => r.error))
        throw new BadRequestException('Corrige los errores antes de aplicar');
      if (!token || token !== hash)
        throw new ConflictException(
          'La hoja o los registros cambiaron. Repite la vista previa.',
        );
      const alta = rows.filter((r) => r.accion === 'alta');
      const cambios = rows.filter((r) => r.accion === 'actualizacion');
      if (!alta.length && !cambios.length)
        return { rows, token: hash, aplicado: false };
      const current = await this.flags(user, manager, frontCode);
      if (
        (alta.length && !current.canCreate) ||
        (cambios.length && !current.canUpdate)
      )
        throw new ForbiddenException(
          'Faltan permisos para aplicar toda la hoja',
        );
      const [key, ...fields] = s.fields;
      const schema = s.fields
        .map(
          (f, i) => f + (i === 1 || f === 'GUIA' ? ' nvarchar(255)' : ' float'),
        )
        .join(',');
      for (const batch of [cambios, alta]) {
        if (!batch.length) continue;
        const json = JSON.stringify(batch.map((r) => r.despues));
        const statement =
          batch === alta
            ? `INSERT dbo.${s.name} (${s.fields}) SELECT ${s.fields} FROM OPENJSON(@0) WITH (${schema})`
            : `UPDATE j SET ${fields.map((f) => f + '=x.' + f).join(',')} FROM dbo.${s.name} j JOIN OPENJSON(@0) WITH (${schema}) x ON x.${key}=j.${key}`;
        await manager.query(
          statement +
            "; IF @@ROWCOUNT <> @1 THROW 51000,'Filas inesperadas',1;",
          [json, batch.length],
        );
      }
      await manager.insert(AuditLogEntity, {
        IDUSUARIO: user.sub,
        ACTION: 'JRQ_IMPORT',
        MODULO: 'DAT_JAA_CAT',
        ENTIDAD: s.name,
        ENTIDAD_ID: hash,
        METADATA_JSON: JSON.stringify({
          resultado: 'aplicado',
          filas: rows.length,
          cambios: [...alta, ...cambios],
        }),
      });
      return { rows, token: hash, aplicado: true };
    };
    return apply
      ? this.db.transaction('SERIALIZABLE', run)
      : run(this.db.manager);
  }
}
