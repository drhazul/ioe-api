import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccessService } from '../access/access.service';
import { isInsumosFrontCode } from '../access/front-backend-catalog';
import type { JwtPayload } from '../auth/jwt.strategy';
import { AddTraspasoArticulosDto } from './dto/add-traspaso-articulos.dto';
import { UpdateTraspasoArticuloDto } from './dto/update-traspaso-articulo.dto';
import { UpdateTraspasoEstatusDto } from './dto/update-traspaso-estatus.dto';
import { CreateTraspasoAlmacenDto } from './dto/create-traspaso-almacen.dto';
import { TraspasosAlmacenesQueryDto } from './dto/traspasos-almacenes-query.dto';
import { UpdateTraspasoSeleccionDto } from './dto/update-traspaso-seleccion.dto';

type BranchScope = { accesoTotal: boolean; sucursales: string[] };

@Injectable()
export class TraspasosAlmacenesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
  ) {}

  private normalizeSucursal(value: unknown): string {
    return String(value ?? '')
      .trim()
      .toUpperCase();
  }

  private async resolveBranchScope(
    user: JwtPayload,
    frontCode = 'DAT_JAA_TRAS',
  ): Promise<BranchScope> {
    const configured = await this.access.getUserBranchScope(
      {
        sub: user.sub,
        roleId: user.roleId,
        username: user.username,
      },
      frontCode,
    );
    if (configured.accesoTotal) return { accesoTotal: true, sucursales: [] };

    const assigned = [
      ...new Set(
        configured.sucursales
          .map((value) => this.normalizeSucursal(value))
          .filter(Boolean),
      ),
    ];
    const hasExplicitAssignments = assigned.length > 0;
    const candidates = hasExplicitAssignments
      ? assigned
      : [this.normalizeSucursal(user.suc)];
    if (!candidates[0]) {
      throw new ForbiddenException('Usuario sin sucursales autorizadas.');
    }

    const params = candidates.map((_, index) => `@${index}`);
    const rows = await this.dataSource.query(
      `SELECT DISTINCT UPPER(LTRIM(RTRIM(SUC))) AS SUC
       FROM dbo.DAT_SUC
       WHERE LTRIM(RTRIM(ISNULL(SUC, ''))) NOT IN ('', '000')
         AND UPPER(LTRIM(RTRIM(SUC))) IN (${params.join(', ')})`,
      candidates,
    );
    const valid = new Set(
      (rows as Array<{ SUC?: unknown }>).map((row) =>
        this.normalizeSucursal(row.SUC),
      ),
    );
    const sucursales = candidates.filter(
      (value) => value !== '000' && valid.has(value),
    );
    if (!sucursales.length) {
      throw new ForbiddenException(
        'Usuario sin sucursales autorizadas válidas.',
      );
    }
    return { accesoTotal: false, sucursales };
  }

  private async assertBranchScope(
    scope: BranchScope,
    sucursales: Array<unknown>,
  ): Promise<void> {
    const requested = sucursales.map((value) => this.normalizeSucursal(value));
    if (
      requested.length === 0 ||
      requested.some((value) => !value || value === '000')
    ) {
      throw new ForbiddenException(
        'Origen y destino deben ser sucursales válidas.',
      );
    }
    const placeholders = requested.map((_, index) => `@${index}`);
    const rows = await this.dataSource.query(
      `SELECT DISTINCT UPPER(LTRIM(RTRIM(SUC))) AS SUC
       FROM dbo.DAT_SUC
       WHERE LTRIM(RTRIM(ISNULL(SUC, ''))) NOT IN ('', '000')
         AND UPPER(LTRIM(RTRIM(SUC))) IN (${placeholders.join(', ')})`,
      requested,
    );
    const valid = new Set(
      (rows as Array<{ SUC?: unknown }>).map((row) =>
        this.normalizeSucursal(row.SUC),
      ),
    );
    if (requested.some((value) => !valid.has(value))) {
      throw new ForbiddenException('Sucursal no registrada en DAT_SUC.');
    }
    if (
      !scope.accesoTotal &&
      requested.some((value) => !scope.sucursales.includes(value))
    ) {
      throw new ForbiddenException(
        'Origen y destino deben estar dentro de las sucursales autorizadas.',
      );
    }
  }

  async findAll(
    query: TraspasosAlmacenesQueryDto,
    user: JwtPayload,
    frontCode?: string,
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 30));
    const clauses: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      clauses.push(sql.replace('?', `@${params.length}`));
      params.push(value);
    };

    const front = frontCode?.trim().toUpperCase() || 'DAT_JAA_TRAS';
    if (front !== 'DAT_JAA_TRAS' && !isInsumosFrontCode(front)) {
      throw new ForbiddenException(
        'Módulo Front no autorizado para traspasos.',
      );
    }
    if (isInsumosFrontCode(front) && query.tipo !== 'T001') {
      throw new ForbiddenException(
        'Insumos solo puede consultar documentos T001.',
      );
    }
    const scope = await this.resolveBranchScope(user, front);
    const selectedBranch = this.normalizeSucursal(query.sucursal);
    if (selectedBranch) {
      await this.assertBranchScope(scope, [selectedBranch]);
    }

    if (query.doc?.trim()) add('DOC LIKE ?', `%${query.doc.trim()}%`);
    if (query.usuario?.trim()) add('USR LIKE ?', `%${query.usuario.trim()}%`);
    if (!scope.accesoTotal) {
      const sourceParams = scope.sucursales.map(
        (_, index) => `@${params.length + index}`,
      );
      params.push(...scope.sucursales);
      const destinationParams = scope.sucursales.map(
        (_, index) => `@${params.length + index}`,
      );
      params.push(...scope.sucursales);
      clauses.push(
        `UPPER(LTRIM(RTRIM(ISNULL(SUC_SAL, '')))) IN (${sourceParams.join(', ')})` +
          ` AND UPPER(LTRIM(RTRIM(ISNULL(SUC_ENT, '')))) IN (${destinationParams.join(', ')})`,
      );
    }
    if (selectedBranch) {
      const index = params.length;
      clauses.push(
        `(UPPER(LTRIM(RTRIM(SUC_SAL))) = @${index} OR UPPER(LTRIM(RTRIM(SUC_ENT))) = @${index})`,
      );
      params.push(selectedBranch);
    }
    if (query.tipo) add('ALM_ENT = ?', query.tipo);
    if (isInsumosFrontCode(front)) {
      add('ESTATUS = ?', 'COMPLETADO');
    } else if (query.estatus) {
      add('ESTATUS = ?', query.estatus);
    }
    if (query.fecha && /^\d{4}-\d{2}-\d{2}$/.test(query.fecha)) {
      clauses.push(
        `FCND >= @${params.length} AND FCND < DATEADD(day, 1, @${params.length})`,
      );
      params.push(query.fecha);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRows = await this.dataSource.query(
      `SELECT COUNT(1) AS total FROM dbo.TRASPASO_CTRL_DOCPRE ${whereSql}`,
      params,
    );
    const items = await this.dataSource.query(
      `SELECT DOC, FCND, FCNC, ESTATUS, CTD, IMP, DOC_ENT, DOC_SAL, CONF_ART,
              ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT, OBS, USR,
              COALESCE(NULLIF(receptor.NOMBRE, ''), receptor.IDOPV) AS COLABORADOR_RECIBIO
       FROM dbo.TRASPASO_CTRL_DOCPRE h
       OUTER APPLY (
         SELECT TOP (1)
                LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))) AS IDOPV,
                LTRIM(RTRIM(CONCAT(ISNULL(p.NOMB, ''), ' ',
                                   ISNULL(p.APELP, ''), ' ',
                                   ISNULL(p.APELM, '')))) AS NOMBRE
         FROM dbo.TRASPASO_DET_ART d
         LEFT JOIN dbo.PV_OPV p
           ON LTRIM(RTRIM(CONVERT(NVARCHAR(50), p.IDOPV))) =
              LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
         WHERE d.DOC = h.DOC
           AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))), '') IS NOT NULL
         ORDER BY d.IDPD
       ) receptor
       ${whereSql}
       ORDER BY h.FCND DESC, h.DOC DESC
       OFFSET @${params.length} ROWS FETCH NEXT @${params.length + 1} ROWS ONLY`,
      [...params, (page - 1) * limit, limit],
    );

    return {
      items,
      total: Number(countRows?.[0]?.total ?? 0),
      page,
      limit,
    };
  }

  async findHistory(pageRaw?: string, limitRaw?: string, user?: JwtPayload) {
    const page = Math.max(1, Number.parseInt(pageRaw ?? '', 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(limitRaw ?? '', 10) || 100),
    );
    if (!user) throw new ForbiddenException('Token de usuario inválido.');
    const scope = await this.resolveBranchScope(user);
    const whereParams: string[] = [];
    let whereSql = '';
    if (!scope.accesoTotal) {
      const pairs = scope.sucursales.flatMap((source) =>
        scope.sucursales.map((destination) => {
          const sourceParam = `@${whereParams.length}`;
          whereParams.push(`${source} · `);
          const destinationParam = `@${whereParams.length}`;
          whereParams.push(` → ${destination} · `);
          return (
            `(LEFT(LTRIM(RTRIM(ISNULL(ALMACEN, ''))), LEN(${sourceParam})) = ${sourceParam}` +
            ` AND CHARINDEX(${destinationParam}, ALMACEN) > 0)`
          );
        }),
      );
      whereSql = `WHERE ${pairs.join(' OR ')}`;
    }
    const count = await this.dataSource.query(
      `SELECT COUNT(1) AS total FROM dbo.TRASPASO_HIST ${whereSql}`,
      whereParams,
    );
    const items = await this.dataSource.query(
      `SELECT ID, FCND, ALMACEN, DESCRIPCION
       FROM dbo.TRASPASO_HIST
       ${whereSql}
       ORDER BY FCND DESC, ID DESC
       OFFSET @${whereParams.length} ROWS FETCH NEXT @${whereParams.length + 1} ROWS ONLY`,
      [...whereParams, (page - 1) * limit, limit],
    );
    return { items, total: Number(count?.[0]?.total ?? 0), page, limit };
  }

  async findBranches(user: JwtPayload) {
    const scope = await this.resolveBranchScope(user);
    const params: unknown[] = [];
    let where = "WHERE LTRIM(RTRIM(ISNULL(SUC, ''))) NOT IN ('', '000')";
    if (!scope.accesoTotal) {
      const placeholders = scope.sucursales.map((_, index) => `@${index}`);
      where += ` AND UPPER(LTRIM(RTRIM(SUC))) IN (${placeholders.join(', ')})`;
      params.push(...scope.sucursales);
    }
    const rows = await this.dataSource.query(
      `SELECT LTRIM(RTRIM(SUC)) AS suc,
              LTRIM(RTRIM(ISNULL([DESC], ''))) AS nombre
       FROM dbo.DAT_SUC ${where}
       ORDER BY SUC`,
      params,
    );
    return rows;
  }

  private requireInsumosFront(frontCode: string): string {
    const front = String(frontCode ?? '')
      .trim()
      .toUpperCase();
    if (!isInsumosFrontCode(front)) {
      throw new ForbiddenException('Módulo Front de insumos inválido.');
    }
    return front;
  }

  async findInsumoHistory(
    filters: Record<string, string>,
    user: JwtPayload,
    rawFront: string,
  ) {
    const front = this.requireInsumosFront(rawFront);
    const sucursal = this.normalizeSucursal(filters.suc ?? user.suc);
    if (!sucursal) throw new BadRequestException('La sucursal es requerida.');
    const scope = await this.resolveBranchScope(user, front);
    await this.assertBranchScope(scope, [sucursal]);

    const page = Math.max(1, Number.parseInt(filters.page ?? '', 10) || 1);
    const limit = Math.min(
      200,
      Math.max(25, Number.parseInt(filters.limit ?? '', 10) || 100),
    );
    const clauses = ['h.SUC = @0'];
    const params: unknown[] = [sucursal];
    const add = (sql: string, value: unknown) => {
      clauses.push(sql.replace('?', `@${params.length}`));
      params.push(value);
    };
    const collaborator = String(filters.colaborador ?? '').trim();
    if (collaborator) {
      const index = params.length;
      clauses.push(`(
        NULLIF(LTRIM(RTRIM(h.COLAB_ID)), '') = @${index}
        OR (NULLIF(LTRIM(RTRIM(h.COLAB_ID)), '') IS NULL
            AND LTRIM(RTRIM(h.COLAB)) = @${index})
      )`);
      params.push(collaborator);
    }
    const article = String(filters.articulo ?? '').trim();
    if (article) add('h.ART LIKE ?', `%${article}%`);
    const from = String(filters.desde ?? '').trim();
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) add('h.FCND >= ?', from);
    const to = String(filters.hasta ?? '').trim();
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      clauses.push(`h.FCND < DATEADD(day, 1, @${params.length})`);
      params.push(to);
    }
    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const countRows = await this.dataSource.query(
      `SELECT COUNT(1) AS total FROM dbo.INSUMO_HIST h ${whereSql}`,
      params,
    );
    const items = await this.dataSource.query(
      `SELECT h.ID, h.SUC, h.LAB, h.ART, h.[DESC], h.CTDA, h.COLAB,
              COALESCE(NULLIF(LTRIM(RTRIM(h.COLAB)), ''), h.COLAB_ID) AS COLABORADOR,
              h.FCND
       FROM dbo.INSUMO_HIST h
       ${whereSql}
       ORDER BY h.FCND DESC, h.ID DESC
       OFFSET @${params.length} ROWS FETCH NEXT @${params.length + 1} ROWS ONLY`,
      [...params, (page - 1) * limit, limit],
    );
    return { items, total: Number(countRows?.[0]?.total ?? 0), page, limit };
  }

  async downloadWorkshopSupplies(
    body: {
      sucursal: string;
      tipo: string;
      articulos: Array<{
        art: string;
        cantidad: number;
        colaboradorId: string;
      }>;
    },
    user: JwtPayload,
    rawFront: string,
  ) {
    const front = this.requireInsumosFront(rawFront);
    const expectedTipo =
      front === 'DAT_JAO_INSUMO_MAQUILADO'
        ? 'MAQUILADO'
        : front === 'DAT_JAO_INSUMO_BISELADO'
          ? 'BISELADO'
          : '';
    const sucursal = this.normalizeSucursal(body.sucursal ?? user.suc);
    const tipo = String(body.tipo ?? '')
      .trim()
      .toUpperCase();
    const clase =
      tipo === 'MAQUILADO' ? 30201 : tipo === 'BISELADO' ? 30202 : 0;
    const articulos = Array.isArray(body.articulos) ? body.articulos : [];
    if (!expectedTipo || tipo !== expectedTipo) {
      throw new ForbiddenException(
        'El Front no autoriza este tipo de descarga.',
      );
    }
    if (
      !sucursal ||
      !clase ||
      articulos.length === 0 ||
      articulos.length > 100
    ) {
      throw new BadRequestException(
        'Sucursal, tipo, colaborador y artículos son requeridos.',
      );
    }
    const scope = await this.resolveBranchScope(user, front);
    await this.assertBranchScope(scope, [sucursal]);

    return this.dataSource.transaction(async (manager) => {
      const descargados: string[] = [];
      for (const item of articulos) {
        const art = String(item.art ?? '').trim();
        const cantidad = Number(item.cantidad);
        const colaboradorId = String(item.colaboradorId ?? '').trim();
        if (
          !art ||
          !colaboradorId ||
          !Number.isFinite(cantidad) ||
          cantidad <= 0
        ) {
          throw new BadRequestException(
            'Artículo, colaborador y cantidad mayor a cero son requeridos.',
          );
        }
        const collaboratorRows = await manager.query(
          `SELECT TOP (1) IDOPV,
                  CONCAT(ISNULL(NOMB, ''), ' ', ISNULL(APELP, ''), ' ', ISNULL(APELM, '')) AS NOMBRE
           FROM dbo.PV_OPV WITH (UPDLOCK, HOLDLOCK)
           WHERE LTRIM(RTRIM(CONVERT(NVARCHAR(50), IDOPV))) = @0
             AND UPPER(LTRIM(RTRIM(ISNULL(ESTATUS, '')))) = 'ACTIVO'
             AND UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = @1
             AND UPPER(LTRIM(RTRIM(ISNULL(DEPTO, '')))) = @2`,
          [
            colaboradorId,
            sucursal,
            tipo === 'BISELADO' ? 'BISELADO' : 'TALLER',
          ],
        );
        if (!collaboratorRows?.length) {
          throw new BadRequestException('Colaborador no asignado o inactivo.');
        }
        const rows = await manager.query(
          `SELECT TOP (1) a.ART, a.DES AS DESCRIPCION, a.CTOP, j.DCLAS,
           ISNULL((
             SELECT SUM(stock.CTDA)
             FROM (
               SELECT m.CTDA
               FROM dbo.DAT_MB51 m WITH (UPDLOCK, HOLDLOCK)
               WHERE m.SUC = @0 AND m.ALMACEN = 'T001' AND m.ART = a.ART
               UNION ALL
               SELECT s.CTDA
               FROM dbo.TRASPASO_STOCK_ALMACEN s WITH (UPDLOCK, HOLDLOCK)
               WHERE s.SUC = @0 AND s.ALMACEN = 'T001' AND s.ART = a.ART
             ) stock
           ), 0) AS EXISTENCIA
           FROM dbo.DAT_ART a WITH (UPDLOCK, HOLDLOCK)
           LEFT JOIN dbo.JRQ_CLAS j ON TRY_CONVERT(FLOAT, a.CLAS) = j.CLAS
           WHERE a.SUC = @0 AND a.ART = @1 AND TRY_CONVERT(FLOAT, a.DEPA) = 3
             AND TRY_CONVERT(FLOAT, a.SUBD) = 302 AND TRY_CONVERT(FLOAT, a.CLAS) = @2`,
          [sucursal, art, clase],
        );
        if (!rows?.length) {
          throw new BadRequestException(
            `El artículo ${art} no pertenece a ${tipo}.`,
          );
        }
        const article = rows[0];
        const collaboratorName = String(
          collaboratorRows[0].NOMBRE ?? '',
        ).trim();
        const oversizedHistoryField = [
          ['Sucursal', sucursal, 10],
          ['Laboratorio', article.DCLAS, 100],
          ['Artículo', article.ART, 10],
          ['Descripción', article.DESCRIPCION, 255],
          ['Colaborador', collaboratorName || colaboradorId, 150],
          ['ID del colaborador', colaboradorId, 50],
        ].find(
          ([, value, maxLength]) =>
            value != null && String(value).trim().length > Number(maxLength),
        );
        if (oversizedHistoryField) {
          throw new BadRequestException(
            `${oversizedHistoryField[0]} supera el tamaño permitido en el historial de Insumos.`,
          );
        }
        const existencia = Number(article.EXISTENCIA ?? 0);
        if (cantidad > existencia) {
          throw new BadRequestException(
            `Existencia insuficiente para ${art}: ${existencia}.`,
          );
        }
        const doc = `INS-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
        await manager.query(
          `INSERT INTO dbo.TRASPASO_STOCK_ALMACEN (DOC, ART, SUC, ALMACEN, CTDA, CTOT, FCND)
           VALUES (@0, @1, @2, 'T001', -@3, -@3 * ISNULL(@4, 0), SYSDATETIME())`,
          [doc, art, sucursal, cantidad, Number(article.CTOP ?? 0)],
        );
        await manager.query(
          `INSERT INTO dbo.INSUMO_HIST (SUC, LAB, ART, [DESC], CTDA, COLAB, COLAB_ID, FCND, DOC, IDPD)
           VALUES (@0, @1, @2, @3, @4, @5, @6, SYSDATETIME(), @7, NULL)`,
          [
            sucursal,
            article.DCLAS,
            art,
            article.DESCRIPCION,
            cantidad,
            collaboratorName,
            colaboradorId,
            doc,
          ],
        );
        descargados.push(art);
      }
      return { descargados };
    });
  }

  async findInsumoHistorySummary(
    sucRaw: string,
    user: JwtPayload,
    rawFront: string,
  ) {
    const front = this.requireInsumosFront(rawFront);
    const sucursal = this.normalizeSucursal(sucRaw ?? user.suc);
    if (!sucursal) throw new BadRequestException('La sucursal es requerida.');
    const scope = await this.resolveBranchScope(user, front);
    await this.assertBranchScope(scope, [sucursal]);
    const items = await this.dataSource.query(
      `SELECT ART, SUM(CTDA) AS CTDA
       FROM dbo.INSUMO_HIST
       WHERE SUC = @0
       GROUP BY ART`,
      [sucursal],
    );
    return { items };
  }

  async findInsumoHistoryCollaborators(
    filters: Record<string, string>,
    user: JwtPayload,
    rawFront: string,
  ) {
    const front = this.requireInsumosFront(rawFront);
    const sucursal = this.normalizeSucursal(filters.suc ?? user.suc);
    if (!sucursal) throw new BadRequestException('La sucursal es requerida.');
    const scope = await this.resolveBranchScope(user, front);
    await this.assertBranchScope(scope, [sucursal]);
    const clauses = ['h.SUC = @0'];
    const params: unknown[] = [sucursal];
    const add = (sql: string, value: unknown) => {
      clauses.push(sql.replace('?', `@${params.length}`));
      params.push(value);
    };
    const article = String(filters.articulo ?? '').trim();
    if (article) add('h.ART LIKE ?', `%${article}%`);
    const from = String(filters.desde ?? '').trim();
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) add('h.FCND >= ?', from);
    const to = String(filters.hasta ?? '').trim();
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      clauses.push(`h.FCND < DATEADD(day, 1, @${params.length})`);
      params.push(to);
    }
    const items = await this.dataSource.query(
      `SELECT optionRows.ID, MAX(optionRows.NOMBRE) AS NOMBRE
       FROM (
         SELECT
           COALESCE(NULLIF(LTRIM(RTRIM(h.COLAB_ID)), ''), LTRIM(RTRIM(h.COLAB))) AS ID,
           COALESCE(NULLIF(LTRIM(RTRIM(h.COLAB)), ''), LTRIM(RTRIM(h.COLAB_ID))) AS NOMBRE
         FROM dbo.INSUMO_HIST h
         WHERE ${clauses.join(' AND ')}
           AND (NULLIF(LTRIM(RTRIM(h.COLAB_ID)), '') IS NOT NULL
                OR NULLIF(LTRIM(RTRIM(h.COLAB)), '') IS NOT NULL)
       ) optionRows
       GROUP BY optionRows.ID
       ORDER BY NOMBRE, optionRows.ID`,
      params,
    );
    return { items };
  }

  async create(dto: CreateTraspasoAlmacenDto, user: JwtPayload) {
    const almSal = dto.almSal.trim().toUpperCase();
    const almEnt = dto.almEnt.trim().toUpperCase();
    const sucSal = dto.sucSal.trim().toUpperCase();
    const sucEnt = dto.sucEnt.trim().toUpperCase();
    const scope = await this.resolveBranchScope(user);
    await this.assertBranchScope(scope, [sucSal, sucEnt]);
    if (almSal === almEnt) {
      throw new BadRequestException(
        'Los almacenes de salida y entrada deben ser distintos.',
      );
    }
    const sourceKind = this.sourceKind(almSal, almEnt);
    const sourceDoc = dto.docFuente?.trim() || '';
    if (!sourceKind && sourceDoc) {
      throw new BadRequestException(
        'Este origen y destino no admiten un documento fuente.',
      );
    }

    const username = String(user.username || user.sub || 'USUARIO')
      .trim()
      .slice(0, 100);
    return this.dataSource.transaction(async (manager) => {
      const sourceArticles =
        sourceKind && sourceDoc
          ? await this.loadSourceArticles(
              manager,
              sourceKind,
              sourceDoc,
              sucSal,
              user,
            )
          : [];
      const references = {
        docEnt: sourceKind === 'RECEPCION' ? sourceDoc : null,
        docSal: sourceKind === 'TRASPASO_PISO' ? sourceDoc : null,
      };
      const rows = await manager.query(
        `DECLARE @ID BIGINT;
         SELECT @ID = NEXT VALUE FOR dbo.SEQ_TRASPASO_CTRL_DOCPRE;
         DECLARE @DOC NVARCHAR(30) = RIGHT(REPLICATE('0', 8) + CONVERT(VARCHAR(20), @ID), 8);
         WHILE EXISTS (SELECT 1 FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @DOC)
         BEGIN
           SELECT @ID = NEXT VALUE FOR dbo.SEQ_TRASPASO_CTRL_DOCPRE;
           SET @DOC = RIGHT(REPLICATE('0', 8) + CONVERT(VARCHAR(20), @ID), 8);
         END;
         INSERT INTO dbo.TRASPASO_CTRL_DOCPRE
         (DOC, ESTATUS, CTD, IMP, DOC_ENT, DOC_SAL, ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT, OBS, USR, CONF_ART)
         VALUES
           (@DOC, 'BORRADOR', 0, 0, @2, @3, @0, @1, @6, @7, @4, @5, @8);
         SELECT DOC FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @DOC;`,
        [
          almSal,
          almEnt,
          references.docEnt,
          references.docSal,
          dto.obs?.trim() || null,
          username,
          sucSal,
          sucEnt,
          sourceKind && sourceDoc ? 0 : 1,
        ],
      );
      const document = String(rows?.[0]?.DOC ?? '');
      if (!document) {
        throw new BadRequestException('No se pudo crear la solicitud.');
      }
      await this.registerHistory(
        manager,
        document,
        `Se creó correctamente la solicitud de traspaso ${document}.`,
      );
      if (sourceArticles.length) {
        await this.insertArticleRows(
          manager,
          document,
          sourceArticles,
          sucSal,
          almSal,
          false,
        );
        await this.recalculateHeader(manager, document);
      }
      const created = await manager.query(
        `SELECT DOC, FCND, FCNC, ESTATUS, CTD, IMP, DOC_ENT, DOC_SAL, CONF_ART,
                ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT, OBS, USR
         FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      return created?.[0] ?? null;
    });
  }

  async findSourceDocument(
    docRaw: string,
    almSalRaw: string,
    almEntRaw: string,
    sucSalRaw: string,
    user: JwtPayload,
  ) {
    const almSal = String(almSalRaw ?? '')
      .trim()
      .toUpperCase();
    const almEnt = String(almEntRaw ?? '')
      .trim()
      .toUpperCase();
    const sourceKind = this.sourceKind(almSal, almEnt);
    if (!sourceKind) {
      throw new BadRequestException(
        'La combinación de almacenes no requiere documento fuente.',
      );
    }
    const doc = String(docRaw ?? '').trim();
    if (!doc) {
      throw new BadRequestException('Debes indicar el número de documento.');
    }
    const scope = await this.resolveBranchScope(user);
    let sucursal = this.normalizeSucursal(sucSalRaw);
    if (!sucursal && !scope.accesoTotal) {
      const primary = this.normalizeSucursal(user.suc);
      sucursal = scope.sucursales.includes(primary)
        ? primary
        : scope.sucursales.length === 1
          ? scope.sucursales[0]
          : '';
    }
    if (!sucursal) {
      throw new BadRequestException('Indica la sucursal de origen autorizada.');
    }
    await this.assertBranchScope(scope, [sucursal]);
    const articulos = await this.loadSourceArticles(
      this.dataSource,
      sourceKind,
      doc,
      sucursal,
      user,
    );
    return { doc, tipo: sourceKind, articulos };
  }

  private sourceKind(almSal: string, almEnt: string) {
    if (almSal === '002' && almEnt === '001') return 'RECEPCION' as const;
    if (almSal === '001' && almEnt === '002') return 'TRASPASO_PISO' as const;
    return null;
  }

  private async loadSourceArticles(
    executor: any,
    sourceKind: 'RECEPCION' | 'TRASPASO_PISO',
    sourceDoc: string,
    sucursal: string,
    user: JwtPayload,
  ) {
    if (sourceKind === 'RECEPCION') {
      const headers = await executor.query(
        `SELECT TOP (1) r.DOCREC
         FROM dbo.REC_CTRL_DOC_REC r
         INNER JOIN dbo.REC_CAB_PED h ON h.NPED = r.NPED
         WHERE LTRIM(RTRIM(r.DOCREC)) = @0
           AND UPPER(LTRIM(RTRIM(r.ESTATUS_REC))) = 'CONTABILIZADO'
           AND UPPER(LTRIM(RTRIM(ISNULL(r.ALMACEN, '002')))) = '002'
           AND (@1 = '' OR UPPER(LTRIM(RTRIM(h.SUC))) = @1)`,
        [sourceDoc, sucursal],
      );
      if (!headers?.length) {
        throw new BadRequestException(
          `No existe una recepción contabilizada ${sourceDoc} en el almacén 002 para esta sucursal.`,
        );
      }
      const rows = await executor.query(
        `SELECT h.ART, MAX(a.DES) AS DES,
                SUM(ISNULL(h.CTD_ACEP, h.CTD)) AS CTD
         FROM dbo.REC_CTO_HIST h
         LEFT JOIN (
           SELECT SUC, ART, MAX(DES) AS DES
           FROM dbo.DAT_ART
           WHERE SUC = @1
           GROUP BY SUC, ART
         ) a ON UPPER(LTRIM(RTRIM(a.ART))) = UPPER(LTRIM(RTRIM(h.ART)))
         WHERE LTRIM(RTRIM(h.DOCREC)) = @0
           AND ISNULL(h.CTD_ACEP, h.CTD) > 0
         GROUP BY h.ART
         ORDER BY h.ART`,
        [sourceDoc, sucursal],
      );
      return this.normalizeSourceArticles(rows);
    }

    const headers = await executor.query(
      `SELECT TOP (1) DOC, ESTATUS, CONF_ART, SUC_SAL, SUC_ENT
       FROM dbo.TRASPASO_CTRL_DOCPRE
       WHERE LTRIM(RTRIM(DOC)) = @0
         AND ALM_ENT = '001'
         AND (@1 = '' OR UPPER(LTRIM(RTRIM(ISNULL(SUC_ENT, '')))) = @1)
         AND UPPER(LTRIM(RTRIM(ESTATUS))) NOT IN ('CANCELADO', 'RECHAZADO')`,
      [sourceDoc, sucursal],
    );
    if (!headers?.length) {
      throw new BadRequestException(
        `No existe el traspaso de Piso de Venta ${sourceDoc} para esta sucursal.`,
      );
    }
    const scope = await this.resolveBranchScope(user);
    await this.assertBranchScope(scope, [
      headers[0].SUC_SAL,
      headers[0].SUC_ENT,
    ]);
    const sourceCompleted =
      String(headers[0].ESTATUS ?? '')
        .trim()
        .toUpperCase() === 'COMPLETADO';
    if (sourceCompleted && Number(headers[0].CONF_ART ?? 0) !== 1) {
      throw new BadRequestException(
        'El traspaso de Piso de Venta debe tener confirmados sus artículos antes de usarse como origen.',
      );
    }
    const rows = await executor.query(
      `SELECT d.ART, MAX(d.[DESC]) AS DES, SUM(ISNULL(d.CTD, 0)) AS CTD
       FROM dbo.TRASPASO_DET_ART d
       WHERE LTRIM(RTRIM(d.DOC)) = @0
         ${sourceCompleted ? 'AND ISNULL(d.INCLUIR, 1) = 1' : ''}
         AND ISNULL(d.CTD, 0) > 0
       GROUP BY d.ART
       ORDER BY d.ART`,
      [sourceDoc],
    );
    return this.normalizeSourceArticles(rows);
  }

  private normalizeSourceArticles(rows: any[]) {
    const articles = (rows ?? [])
      .map((row) => ({
        art: String(row.ART ?? '')
          .trim()
          .toUpperCase(),
        descripcion: String(row.DES ?? '').trim(),
        cantidad: Number(row.CTD) || 0,
      }))
      .filter((row) => row.art && row.cantidad > 0);
    if (!articles.length) {
      throw new BadRequestException(
        'El documento fuente no contiene artículos con cantidad mayor a cero.',
      );
    }
    return articles;
  }

  async addArticles(
    doc: string,
    dto: AddTraspasoArticulosDto,
    user: JwtPayload,
  ) {
    const document = doc.trim().toUpperCase();
    return this.dataSource.transaction(async (manager) => {
      const headers = await manager.query(
        `SELECT ESTATUS, ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      if (!headers?.length) {
        throw new BadRequestException('No existe la solicitud de traspaso.');
      }
      const scope = await this.resolveBranchScope(user);
      await this.assertBranchScope(scope, [
        headers[0].SUC_SAL,
        headers[0].SUC_ENT,
      ]);
      if (String(headers[0].ESTATUS).toUpperCase() !== 'BORRADOR') {
        throw new BadRequestException(
          'Solo se pueden agregar artículos a solicitudes en BORRADOR.',
        );
      }

      if (
        String(headers[0].ALM_ENT ?? '')
          .trim()
          .toUpperCase() === 'T001'
      ) {
        const sucursal = String(headers[0].SUC_SAL ?? user.suc ?? '')
          .trim()
          .toUpperCase();
        const articulos = Array.from(
          new Set(dto.articulos.map((item) => item.art.trim().toUpperCase())),
        );
        const articuloParams = articulos
          .map((_, index) => `@${index + 1}`)
          .join(', ');
        const validos = await manager.query(
          `SELECT DISTINCT UPPER(LTRIM(RTRIM(ART))) AS ART
           FROM dbo.DAT_ART
           WHERE SUC = @0
             AND TRY_CONVERT(FLOAT, DEPA) = 3
             AND TRY_CONVERT(FLOAT, SUBD) = 302
             AND UPPER(LTRIM(RTRIM(ART))) IN (${articuloParams})`,
          [sucursal, ...articulos],
        );
        if (validos.length !== articulos.length) {
          throw new BadRequestException(
            'Los traspasos a Taller solo permiten artículos de la jerarquía TALLER / INSUMOS.',
          );
        }
      }

      const almacenSalida = String(headers[0].ALM_SAL ?? '')
        .trim()
        .toUpperCase();
      const sucursalSalida = String(headers[0].SUC_SAL ?? user.suc ?? '')
        .trim()
        .toUpperCase();
      await this.insertArticleRows(
        manager,
        document,
        dto.articulos,
        sucursalSalida,
        almacenSalida,
      );

      await this.recalculateHeader(manager, document);
      await this.registerHistory(
        manager,
        document,
        `Se añadieron ${dto.articulos.length} artículo(s) a la solicitud ${document}.`,
      );

      return manager.query(
        `SELECT IDPD, DOC, ART, CTD, BLOQ, [DESC], EXIST_T, IMP, TOTAL, ESTATUS
         FROM dbo.TRASPASO_DET_ART WHERE DOC = @0 ORDER BY IDPD`,
        [document],
      );
    });
  }

  private async insertArticleRows(
    manager: any,
    document: string,
    items: Array<{ art: string; descripcion: string; cantidad: number }>,
    sucursal: string,
    almacenSalida: string,
    include = true,
  ) {
    const codigoSucursal = sucursal.trim().toUpperCase();
    for (const item of items) {
      const articulo = item.art.trim().toUpperCase();
      const catalogRows = codigoSucursal
        ? await manager.query(
            `SELECT ISNULL(MAX(TRY_CONVERT(DECIMAL(18, 4), NULLIF(CTOP, 0))), 0) AS IMP,
                    MAX(CASE WHEN ISNULL(BLOQ, 0) <> 0 THEN 1 ELSE 0 END) AS BLOQ
               FROM dbo.DAT_ART
               WHERE SUC = @0 AND UPPER(LTRIM(RTRIM(ART))) = @1
              `,
            [codigoSucursal, articulo],
          )
        : [];
      const stockRows = codigoSucursal
        ? await manager.query(
            `SELECT ISNULL(SUM(CTDA), 0) AS EXIST_T
               FROM (
                 SELECT CTDA FROM dbo.DAT_MB51
                 WHERE SUC = @0 AND ALMACEN = @1 AND UPPER(LTRIM(RTRIM(ART))) = @2
                 UNION ALL
                 SELECT CTDA FROM dbo.TRASPASO_STOCK_ALMACEN
                 WHERE SUC = @0 AND ALMACEN = @1 AND UPPER(LTRIM(RTRIM(ART))) = @2
               ) stock`,
            [codigoSucursal, almacenSalida, articulo],
          )
        : [];
      const importe = Number(catalogRows?.[0]?.IMP ?? 0) || 0;
      const bloqueado = Number(catalogRows?.[0]?.BLOQ ?? 0) !== 0;
      const existencia = Number(stockRows?.[0]?.EXIST_T ?? 0) || 0;
      const cantidad = Number(item.cantidad) || 0;
      await manager.query(
        `INSERT INTO dbo.TRASPASO_DET_ART
             (DOC, ART, CTD, BLOQ, [DESC], EXIST_T, IMP, TOTAL, ESTATUS, INCLUIR)
           VALUES (@0, @1, @2, @3, @4, @5, @6, @7, 'BORRADOR', @8)`,
        [
          document,
          articulo,
          cantidad,
          bloqueado,
          item.descripcion.trim() || null,
          existencia,
          importe,
          cantidad * importe,
          include,
        ],
      );
    }
  }

  async findArticles(
    doc: string,
    user: JwtPayload,
    filters: Record<string, string> = {},
    frontCode?: string,
  ) {
    const document = doc.trim().toUpperCase();
    const front = frontCode?.trim().toUpperCase() || 'DAT_JAA_TRAS';
    if (front !== 'DAT_JAA_TRAS' && !isInsumosFrontCode(front)) {
      throw new ForbiddenException(
        'Módulo Front no autorizado para traspasos.',
      );
    }
    const headers = await this.dataSource.query(
      `SELECT ALM_SAL, SUC_SAL, ALM_ENT, SUC_ENT, CONF_ART
       FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
      [document],
    );
    if (!headers?.length) return [];
    if (
      isInsumosFrontCode(front) &&
      String(headers[0].ALM_ENT ?? '')
        .trim()
        .toUpperCase() !== 'T001'
    ) {
      throw new ForbiddenException('Documento fuera del alcance de insumos.');
    }
    const scope = await this.resolveBranchScope(user, front);
    await this.assertBranchScope(scope, [
      headers[0].SUC_SAL,
      headers[0].SUC_ENT,
    ]);
    const sucursal = String(headers[0].SUC_SAL ?? user.suc ?? '')
      .trim()
      .toUpperCase();
    const almacenSalida = String(headers[0].ALM_SAL ?? '')
      .trim()
      .toUpperCase();
    const almacenEntrada = String(headers[0].ALM_ENT ?? '')
      .trim()
      .toUpperCase();
    const sucursalDestino = String(headers[0].SUC_ENT ?? user.suc ?? '')
      .trim()
      .toUpperCase();
    const confirmed = Number(headers[0].CONF_ART ?? 1) === 1;
    const params: unknown[] = [
      document,
      sucursal,
      almacenSalida,
      sucursalDestino,
      almacenEntrada,
    ];
    const conditions: string[] = [];
    const addCondition = (column: string, value: unknown) => {
      params.push(value);
      conditions.push(`art.${column} = @${params.length - 1}`);
    };
    const hierarchyColumns = [
      ['depa', 'DEPA'],
      ['subd', 'SUBD'],
      ['clas', 'CLAS'],
      ['scla', 'SCLA'],
      ['scla2', 'SCLA2'],
      ['sph', 'SPH'],
      ['cyl', 'CYL'],
      ['adic', 'ADIC'],
    ] as const;
    for (const [key, column] of hierarchyColumns) {
      const raw = filters[key];
      if (raw == null || raw.trim() === '') continue;
      const value = Number(raw.trim().replace(',', '.'));
      if (Number.isFinite(value)) addCondition(column, value);
    }
    const search = String(filters.buscar ?? '').trim();
    const searchColumns: Record<string, string> = {
      ART: 'ART',
      UPC: 'UPC',
      DES: 'DES',
      MODELO: 'MODELO',
    };
    const searchColumn =
      searchColumns[String(filters.buscarPor ?? 'DES').toUpperCase()];
    if (search && searchColumn) {
      params.push(`%${search}%`);
      conditions.push(`art.${searchColumn} LIKE @${params.length - 1}`);
    }
    const catalogFilter = conditions.length
      ? `AND EXISTS (
           SELECT 1
           FROM dbo.DAT_ART art
           WHERE art.SUC = @1
             AND UPPER(LTRIM(RTRIM(art.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
             AND ${conditions.join(' AND ')}
         )`
      : '';
    return this.dataSource.query(
      `;WITH DocumentArticles AS (
         SELECT DISTINCT UPPER(LTRIM(RTRIM(ART))) AS ART
         FROM dbo.TRASPASO_DET_ART
         WHERE DOC = @0
       ), ArticleCatalog AS (
         SELECT UPPER(LTRIM(RTRIM(a.ART))) AS ART,
                MAX(CASE WHEN ISNULL(a.BLOQ, 0) <> 0 THEN 1 ELSE 0 END) AS BLOQ,
                MAX(TRY_CONVERT(DECIMAL(18, 4), NULLIF(a.CTOP, 0))) AS IMP
         FROM dbo.DAT_ART a
         INNER JOIN DocumentArticles da
           ON da.ART = UPPER(LTRIM(RTRIM(a.ART)))
         WHERE a.SUC = @1
         GROUP BY UPPER(LTRIM(RTRIM(a.ART)))
       ), StockRows AS (
         SELECT SUC, ALMACEN, UPPER(LTRIM(RTRIM(ART))) AS ART, CTDA
         FROM dbo.DAT_MB51
         WHERE (SUC = @1 AND ALMACEN = @2)
            OR (SUC = @3 AND ALMACEN = @4)
         UNION ALL
         SELECT SUC, ALMACEN, UPPER(LTRIM(RTRIM(ART))) AS ART, CTDA
         FROM dbo.TRASPASO_STOCK_ALMACEN
         WHERE (SUC = @1 AND ALMACEN = @2)
            OR (SUC = @3 AND ALMACEN = @4)
       ), StockByArticle AS (
         SELECT r.SUC, r.ALMACEN, r.ART, SUM(ISNULL(r.CTDA, 0)) AS EXISTENCIA
         FROM StockRows r
         INNER JOIN DocumentArticles da ON da.ART = r.ART
         GROUP BY r.SUC, r.ALMACEN, r.ART
       )
       SELECT d.IDPD, d.DOC, d.ART, d.CTD,
              CAST(COALESCE(c.BLOQ, CONVERT(INT, d.BLOQ), 0) AS BIT) AS BLOQ,
              d.[DESC],
              laboratorio.LABORATORIO,
              ISNULL(stockOrigen.EXISTENCIA, 0) AS EXIST_ORIG,
              ISNULL(stockDestino.EXISTENCIA, 0) AS EXIST_DEST,
              COALESCE(c.IMP, d.IMP, 0) AS IMP,
              ISNULL(d.CTD, 0) * COALESCE(c.IMP, d.IMP, 0) AS TOTAL,
              d.ESTATUS, d.INCLUIR AS INCLUIDO,
              d.USR_R AS COLAB_ID,
              COALESCE(NULLIF(LTRIM(RTRIM(CONCAT(ISNULL(receptor.NOMB, ''), ' ',
                                                   ISNULL(receptor.APELP, ''), ' ',
                                                   ISNULL(receptor.APELM, '')))), ''),
                       LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
              ) AS COLABORADOR_RECIBIO
       FROM dbo.TRASPASO_DET_ART d
       OUTER APPLY (
         SELECT TOP (1) p.NOMB, p.APELP, p.APELM
         FROM dbo.PV_OPV p
         WHERE LTRIM(RTRIM(CONVERT(NVARCHAR(50), p.IDOPV))) =
               LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
       ) receptor
       OUTER APPLY (
         SELECT TOP (1) LTRIM(RTRIM(c.DCLAS)) AS LABORATORIO
         FROM dbo.DAT_ART a
         INNER JOIN dbo.JRQ_CLAS c
           ON TRY_CONVERT(FLOAT, a.CLAS) = c.CLAS
         WHERE a.SUC = @1
           AND UPPER(LTRIM(RTRIM(a.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
           AND TRY_CONVERT(FLOAT, a.DEPA) = 3
           AND TRY_CONVERT(FLOAT, a.SUBD) = 302
           AND c.CLAS IN (30201, 30202)
         ORDER BY c.CLAS
       ) laboratorio
       LEFT JOIN ArticleCatalog c
         ON c.ART = UPPER(LTRIM(RTRIM(d.ART)))
       LEFT JOIN StockByArticle stockOrigen
         ON stockOrigen.SUC = @1 AND stockOrigen.ALMACEN = @2
        AND stockOrigen.ART = UPPER(LTRIM(RTRIM(d.ART)))
       LEFT JOIN StockByArticle stockDestino
         ON stockDestino.SUC = @3 AND stockDestino.ALMACEN = @4
        AND stockDestino.ART = UPPER(LTRIM(RTRIM(d.ART)))
       WHERE d.DOC = @0
         AND (@${params.length} = 0 OR d.INCLUIR = 1)
         ${catalogFilter}
       ORDER BY d.IDPD`,
      [...params, confirmed ? 1 : 0],
    );
  }

  async updateArticleSelection(
    doc: string,
    dto: UpdateTraspasoSeleccionDto,
    user: JwtPayload,
  ) {
    const document = doc.trim().toUpperCase();
    return this.dataSource.transaction(async (manager) => {
      const headers = await manager.query(
        `SELECT DOC_ENT, DOC_SAL, SUC_SAL, SUC_ENT FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      if (!headers?.length) {
        throw new BadRequestException('No existe la solicitud de traspaso.');
      }
      const scope = await this.resolveBranchScope(user);
      await this.assertBranchScope(scope, [
        headers[0].SUC_SAL,
        headers[0].SUC_ENT,
      ]);
      await this.assertDraft(manager, document);
      if (!headers[0].DOC_ENT && !headers[0].DOC_SAL) {
        throw new BadRequestException(
          'La selección de artículos solo está disponible para traspasos con documento fuente.',
        );
      }

      if (!dto.confirmar) {
        await manager.query(
          `UPDATE dbo.TRASPASO_CTRL_DOCPRE SET CONF_ART = 0 WHERE DOC = @0`,
          [document],
        );
        await this.registerHistory(
          manager,
          document,
          `Se habilitó la edición de artículos del traspaso ${document}.`,
        );
      } else {
        const selected = dto.articulos ?? [];
        if (!selected.length) {
          throw new BadRequestException(
            'Selecciona al menos un artículo para confirmar el traspaso.',
          );
        }
        const selectedJson = JSON.stringify(selected);
        const valid = await manager.query(
          `SELECT COUNT(1) AS total
           FROM dbo.TRASPASO_DET_ART
           WHERE DOC = @0 AND CTD > 0
             AND IDPD IN (SELECT IDPD FROM OPENJSON(@1) WITH (IDPD BIGINT '$'))`,
          [document, selectedJson],
        );
        if (Number(valid?.[0]?.total ?? 0) !== selected.length) {
          throw new BadRequestException(
            'Uno o más artículos seleccionados no pertenecen al documento o no tienen cantidad válida.',
          );
        }
        await manager.query(
          `UPDATE dbo.TRASPASO_DET_ART
           SET INCLUIR = CASE WHEN IDPD IN (
             SELECT IDPD FROM OPENJSON(@1) WITH (IDPD BIGINT '$')
           ) THEN 1 ELSE 0 END
           WHERE DOC = @0`,
          [document, selectedJson],
        );
        await manager.query(
          `UPDATE dbo.TRASPASO_CTRL_DOCPRE SET CONF_ART = 1 WHERE DOC = @0`,
          [document],
        );
        await this.recalculateHeader(manager, document);
        await this.registerHistory(
          manager,
          document,
          `Se confirmaron ${selected.length} artículos para el traspaso ${document}.`,
        );
      }

      const result = await manager.query(
        `SELECT DOC, FCND, FCNC, ESTATUS, CTD, IMP, DOC_ENT, DOC_SAL, CONF_ART,
                ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT, OBS, USR
         FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      return result?.[0] ?? null;
    });
  }

  async updateArticle(
    doc: string,
    idpd: string,
    dto: UpdateTraspasoArticuloDto,
    user: JwtPayload,
  ) {
    const document = doc.trim().toUpperCase();
    const detailId = Number.parseInt(idpd, 10);
    if (!Number.isInteger(detailId) || detailId <= 0) {
      throw new BadRequestException('Identificador de artículo inválido.');
    }
    return this.dataSource.transaction(async (manager) => {
      const headers = await manager.query(
        `SELECT SUC_SAL, SUC_ENT FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      if (!headers?.length) {
        throw new BadRequestException('No existe la solicitud de traspaso.');
      }
      const scope = await this.resolveBranchScope(user);
      await this.assertBranchScope(scope, [
        headers[0].SUC_SAL,
        headers[0].SUC_ENT,
      ]);
      const sucursal = String(headers[0]?.SUC_SAL ?? user.suc ?? '')
        .trim()
        .toUpperCase();
      await this.assertDraft(manager, document);
      const details = await manager.query(
        `SELECT ART, CTD FROM dbo.TRASPASO_DET_ART WHERE DOC = @0 AND IDPD = @1`,
        [document, detailId],
      );
      if (!details?.length) {
        throw new BadRequestException('El artículo no pertenece al documento.');
      }
      const catalogRows = sucursal
        ? await manager.query(
            `SELECT ISNULL(MAX(TRY_CONVERT(DECIMAL(18, 4), NULLIF(CTOP, 0))), 0) AS IMP
             FROM dbo.DAT_ART
             WHERE SUC = @0 AND UPPER(LTRIM(RTRIM(ART))) = @1
            `,
            [sucursal, String(details[0].ART).trim().toUpperCase()],
          )
        : [];
      const cost = Number(catalogRows?.[0]?.IMP ?? 0) || 0;
      const updated = await manager.query(
        `UPDATE dbo.TRASPASO_DET_ART
         SET CTD = @2, IMP = @3, TOTAL = @2 * @3
         OUTPUT INSERTED.IDPD
         WHERE DOC = @0 AND IDPD = @1`,
        [document, detailId, dto.cantidad, cost],
      );
      if (!updated?.length) {
        throw new BadRequestException('El artículo no pertenece al documento.');
      }
      await this.recalculateHeader(manager, document);
      await this.registerHistory(
        manager,
        document,
        `Se actualizó la cantidad del artículo ${String(details[0].ART).trim()} a ${dto.cantidad} en la solicitud ${document}.`,
      );
      return { updated: true };
    });
  }

  async removeArticle(doc: string, idpd: string, user: JwtPayload) {
    const document = doc.trim().toUpperCase();
    const detailId = Number.parseInt(idpd, 10);
    if (!Number.isInteger(detailId) || detailId <= 0) {
      throw new BadRequestException('Identificador de artículo inválido.');
    }
    return this.dataSource.transaction(async (manager) => {
      const headers = await manager.query(
        `SELECT SUC_SAL, SUC_ENT FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      if (!headers?.length) {
        throw new BadRequestException('No existe la solicitud de traspaso.');
      }
      const scope = await this.resolveBranchScope(user);
      await this.assertBranchScope(scope, [
        headers[0].SUC_SAL,
        headers[0].SUC_ENT,
      ]);
      await this.assertDraft(manager, document);
      const removed = await manager.query(
        `DELETE FROM dbo.TRASPASO_DET_ART
         OUTPUT DELETED.IDPD, DELETED.ART
         WHERE DOC = @0 AND IDPD = @1`,
        [document, detailId],
      );
      if (!removed?.length) {
        throw new BadRequestException('El artículo no pertenece al documento.');
      }
      await this.recalculateHeader(manager, document);
      await this.registerHistory(
        manager,
        document,
        `Se retiró el artículo ${String(removed[0].ART).trim()} de la solicitud ${document}.`,
      );
      return { deleted: true };
    });
  }

  private async assertDraft(manager: any, document: string) {
    const headers = await manager.query(
      `SELECT ESTATUS FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
      [document],
    );
    if (!headers?.length) {
      throw new BadRequestException('No existe la solicitud de traspaso.');
    }
    if (String(headers[0].ESTATUS).toUpperCase() !== 'BORRADOR') {
      throw new BadRequestException(
        'Solo se pueden modificar artículos en solicitudes BORRADOR.',
      );
    }
  }

  private async recalculateHeader(manager: any, document: string) {
    await manager.query(
      `UPDATE dbo.TRASPASO_CTRL_DOCPRE
       SET CTD = COALESCE((SELECT SUM(CTD) FROM dbo.TRASPASO_DET_ART WHERE DOC = @0 AND INCLUIR = 1), 0),
           IMP = COALESCE((SELECT SUM(TOTAL) FROM dbo.TRASPASO_DET_ART WHERE DOC = @0 AND INCLUIR = 1), 0)
       WHERE DOC = @0`,
      [document],
    );
  }

  private async registerHistory(
    manager: any,
    document: string,
    description: string,
  ) {
    const headers = await manager.query(
      `SELECT SUC_SAL, ALM_SAL, SUC_ENT, ALM_ENT
       FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
      [document],
    );
    const header = headers?.[0];
    if (!header) return;
    const source = `${String(header.SUC_SAL ?? '').trim()} · ${String(header.ALM_SAL ?? '').trim()}`;
    const destination = `${String(header.SUC_ENT ?? '').trim()} · ${String(header.ALM_ENT ?? '').trim()}`;
    await manager.query(
      `INSERT INTO dbo.TRASPASO_HIST (FCND, ALMACEN, DESCRIPCION)
       VALUES (GETDATE(), @0, @1)`,
      [`${source} → ${destination}`, description],
    );
  }

  async updateStatus(
    doc: string,
    dto: UpdateTraspasoEstatusDto,
    user: JwtPayload,
  ) {
    const document = doc.trim().toUpperCase();
    const target = dto.estatus.trim().toUpperCase();
    return this.dataSource.transaction(async (manager) => {
      const headers = await manager.query(
        `SELECT ESTATUS, ALM_SAL, ALM_ENT, SUC_SAL, SUC_ENT, CONF_ART, DOC_ENT, DOC_SAL
         FROM dbo.TRASPASO_CTRL_DOCPRE WHERE DOC = @0`,
        [document],
      );
      if (!headers?.length) {
        throw new BadRequestException('No existe la solicitud de traspaso.');
      }
      const scope = await this.resolveBranchScope(user);
      await this.assertBranchScope(scope, [
        headers[0].SUC_SAL,
        headers[0].SUC_ENT,
      ]);

      const current = String(headers[0].ESTATUS).toUpperCase();
      const destination = String(headers[0].ALM_ENT ?? '')
        .trim()
        .toUpperCase();
      const allowed: Record<string, string[]> = {
        BORRADOR: ['LIBERADO', 'CANCELADO'],
        LIBERADO: ['ENVIADO', 'CANCELADO', 'RECHAZADO'],
        ENVIADO: ['COMPLETADO', 'RECHAZADO'],
      };
      if (!allowed[current]?.includes(target)) {
        throw new BadRequestException(
          `No se permite cambiar el estatus de ${current} a ${target}.`,
        );
      }
      if (
        target === 'LIBERADO' &&
        (headers[0].DOC_ENT || headers[0].DOC_SAL) &&
        Number(headers[0].CONF_ART ?? 0) !== 1
      ) {
        throw new BadRequestException(
          'Confirma los artículos seleccionados antes de liberar el traspaso.',
        );
      }

      let workshopReceiverId: string | null = null;
      if (target === 'LIBERADO' && destination === 'T001') {
        workshopReceiverId = dto.usrR?.trim() ?? '';
        if (!workshopReceiverId) {
          throw new BadRequestException(
            'Selecciona al colaborador de Taller que recibirá el traspaso.',
          );
        }
        const destinationBranch = this.normalizeSucursal(headers[0].SUC_ENT);
        if (!destinationBranch || destinationBranch === '000') {
          throw new BadRequestException(
            'El traspaso no tiene una sucursal destino válida para recibir insumos.',
          );
        }
        const receivers = await manager.query(
          `SELECT TOP (1) IDOPV
           FROM dbo.PV_OPV
           WHERE LTRIM(RTRIM(CONVERT(NVARCHAR(50), IDOPV))) = @0
             AND UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = @1
             AND UPPER(LTRIM(RTRIM(ISNULL(DEPTO, '')))) IN ('TALLER', 'BISELADO')
             AND UPPER(LTRIM(RTRIM(ISNULL(ESTATUS, '')))) = 'ACTIVO'`,
          [workshopReceiverId, destinationBranch],
        );
        if (!receivers?.length) {
          throw new BadRequestException(
            'Selecciona un colaborador activo de Taller o Biselado de la sucursal destino.',
          );
        }
      }

      if (
        target === 'LIBERADO' ||
        target === 'ENVIADO' ||
        target === 'COMPLETADO'
      ) {
        const counts = await manager.query(
          `SELECT COUNT(1) AS total
           FROM dbo.TRASPASO_DET_ART
           WHERE DOC = @0 AND INCLUIR = 1 AND CTD > 0`,
          [document],
        );
        if (Number(counts?.[0]?.total ?? 0) === 0) {
          throw new BadRequestException(
            'Agrega al menos un artículo antes de avanzar el traspaso.',
          );
        }
      }

      if (target === 'LIBERADO') {
        const sourceBranch = String(headers[0].SUC_SAL ?? user.suc ?? '')
          .trim()
          .toUpperCase();
        const sourceWarehouse = String(headers[0].ALM_SAL ?? '')
          .trim()
          .toUpperCase();
        const shortages = await manager.query(
          `SELECT d.ART,
                  MAX(d.[DESC]) AS DES,
                  SUM(ISNULL(d.CTD, 0)) AS SOLICITADO,
                  ISNULL(stock.EXISTENCIA, 0) AS EXISTENCIA
           FROM dbo.TRASPASO_DET_ART d
           OUTER APPLY (
             SELECT SUM(ISNULL(m.CTDA, 0)) AS EXISTENCIA
             FROM (
               SELECT SUC, ALMACEN, ART, CTDA FROM dbo.DAT_MB51
               UNION ALL
               SELECT SUC, ALMACEN, ART, CTDA FROM dbo.TRASPASO_STOCK_ALMACEN
             ) m
             WHERE m.SUC = @1
               AND m.ALMACEN = @2
               AND UPPER(LTRIM(RTRIM(m.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
           ) stock
           WHERE d.DOC = @0 AND d.INCLUIR = 1
           GROUP BY d.ART, stock.EXISTENCIA
           HAVING SUM(ISNULL(d.CTD, 0)) > ISNULL(stock.EXISTENCIA, 0)
           ORDER BY d.ART`,
          [document, sourceBranch, sourceWarehouse],
        );
        if (shortages.length) {
          const detail = shortages
            .map(
              (row: any) =>
                `${String(row.ART ?? '').trim()} — existencia ${Number(row.EXISTENCIA) || 0}, solicitada ${Number(row.SOLICITADO) || 0}`,
            )
            .join('; ');
          throw new BadRequestException(
            `No se puede liberar por existencia insuficiente en el almacén de origen: ${detail}.`,
          );
        }
      }

      if (target === 'COMPLETADO') {
        const sourceBranch = String(headers[0].SUC_SAL ?? user.suc ?? '')
          .trim()
          .toUpperCase();
        const destinationBranch = String(headers[0].SUC_ENT ?? user.suc ?? '')
          .trim()
          .toUpperCase();
        const sourceWarehouse = String(headers[0].ALM_SAL ?? '')
          .trim()
          .toUpperCase();
        const destinationWarehouse = String(headers[0].ALM_ENT ?? '')
          .trim()
          .toUpperCase();

        if (sourceBranch !== destinationBranch) {
          throw new BadRequestException(
            'La contabilización de traspasos entre sucursales requiere el flujo de recepción correspondiente.',
          );
        }

        const alreadyPosted = await manager.query(
          `SELECT
             (SELECT COUNT(1) FROM dbo.TRASPASO_STOCK_ALMACEN WHERE DOC = @0)
             +
             (SELECT COUNT(1) FROM dbo.DAT_MB51
              WHERE CLSM IN (111, 112) AND TXT LIKE @1) AS total`,
          [document, `TRASPASO APP DOC ${document} %`],
        );
        if (Number(alreadyPosted?.[0]?.total ?? 0) > 0) {
          throw new BadRequestException(
            'Este traspaso ya tiene movimientos de inventario registrados; no se duplicará la contabilización.',
          );
        }

        const alreadyCounted = await manager.query(
          `SELECT COUNT(1) AS total
           FROM dbo.TRASPASO_DET_ART
           WHERE DOC = @0 AND INCLUIR = 1 AND FCN_CONT IS NOT NULL`,
          [document],
        );
        if (Number(alreadyCounted?.[0]?.total ?? 0) > 0) {
          throw new BadRequestException(
            'El detalle ya tiene fecha de contabilización; revisa sus movimientos antes de continuar.',
          );
        }

        const shortages = await manager.query(
          `SELECT d.ART,
                  MAX(d.[DESC]) AS DES,
                  SUM(ISNULL(d.CTD, 0)) AS SOLICITADO,
                  ISNULL(stock.EXISTENCIA, 0) AS EXISTENCIA
           FROM dbo.TRASPASO_DET_ART d
           OUTER APPLY (
             SELECT SUM(ISNULL(m.CTDA, 0)) AS EXISTENCIA
             FROM (
               SELECT SUC, ALMACEN, ART, CTDA FROM dbo.DAT_MB51
               UNION ALL
               SELECT SUC, ALMACEN, ART, CTDA FROM dbo.TRASPASO_STOCK_ALMACEN
             ) m
             WHERE m.SUC = @1
               AND m.ALMACEN = @2
               AND UPPER(LTRIM(RTRIM(m.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
           ) stock
           WHERE d.DOC = @0 AND d.INCLUIR = 1
           GROUP BY d.ART, stock.EXISTENCIA
           HAVING SUM(ISNULL(d.CTD, 0)) > ISNULL(stock.EXISTENCIA, 0)
           ORDER BY d.ART`,
          [document, sourceBranch, sourceWarehouse],
        );
        if (shortages.length) {
          const detail = shortages
            .map(
              (row: any) =>
                `${String(row.ART ?? '').trim()} — existencia ${Number(row.EXISTENCIA) || 0}, solicitada ${Number(row.SOLICITADO) || 0}`,
            )
            .join('; ');
          throw new BadRequestException(
            `No se puede contabilizar por existencia insuficiente en el almacén de origen: ${detail}.`,
          );
        }

        if (destinationWarehouse === 'T001') {
          const oversizedHistory = await manager.query(
            `SELECT TOP (1) d.IDPD
             FROM dbo.TRASPASO_DET_ART d
             CROSS APPLY (
               SELECT TOP (1) LTRIM(RTRIM(j.DCLAS)) AS LAB
               FROM dbo.DAT_ART a
               INNER JOIN dbo.JRQ_CLAS j
                 ON TRY_CONVERT(FLOAT, a.CLAS) = j.CLAS
               WHERE a.SUC = @1
                 AND UPPER(LTRIM(RTRIM(a.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
                 AND TRY_CONVERT(FLOAT, a.DEPA) = 3
                 AND TRY_CONVERT(FLOAT, a.SUBD) = 302
                 AND TRY_CONVERT(FLOAT, a.CLAS) IN (30201, 30202)
                 AND j.CLAS IN (30201, 30202)
               ORDER BY j.CLAS
             ) clase
             OUTER APPLY (
               SELECT TOP (1) LTRIM(RTRIM(CONCAT(ISNULL(p.NOMB, ''), ' ',
                                                  ISNULL(p.APELP, ''), ' ',
                                                  ISNULL(p.APELM, '')))) AS NOMBRE
               FROM dbo.PV_OPV p
               WHERE LTRIM(RTRIM(CONVERT(NVARCHAR(50), p.IDOPV))) =
                     LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
             ) receptor
             WHERE d.DOC = @0 AND d.INCLUIR = 1 AND ISNULL(d.CTD, 0) > 0
               AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))), '') IS NOT NULL
               AND (
                 LEN(@1) > 10 OR LEN(LTRIM(RTRIM(d.ART))) > 10 OR
                 LEN(clase.LAB) > 100 OR LEN(d.[DESC]) > 255 OR
                 LEN(COALESCE(NULLIF(receptor.NOMBRE, ''),
                              LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))))) > 150
               )`,
            [document, destinationBranch],
          );
          if (oversizedHistory?.length) {
            throw new BadRequestException(
              'Un dato del traspaso supera el tamaño permitido en el historial de Insumos; revisa artículo, sucursal o colaborador.',
            );
          }
        }

        await manager.query(
          `INSERT INTO dbo.TRASPASO_STOCK_ALMACEN
             (DOC, ART, SUC, ALMACEN, CTDA, CTOT, FCND)
           SELECT @0, d.ART, loc.SUC, loc.ALMACEN,
                  SUM(loc.SIGNO * ABS(ISNULL(d.CTD, 0))),
                  SUM(loc.SIGNO * ABS(ISNULL(d.TOTAL, 0))), GETDATE()
           FROM dbo.TRASPASO_DET_ART d
           CROSS JOIN (VALUES (@1, @2, -1), (@3, @4, 1)) loc(SUC, ALMACEN, SIGNO)
           WHERE d.DOC = @0 AND d.INCLUIR = 1 AND ISNULL(d.CTD, 0) > 0
           GROUP BY d.ART, loc.SUC, loc.ALMACEN`,
          [
            document,
            sourceBranch,
            sourceWarehouse,
            destinationBranch,
            destinationWarehouse,
          ],
        );
        await manager.query(
          `UPDATE dbo.TRASPASO_DET_ART
           SET FCN_CONT = GETDATE(), ESTATUS = 'COMPLETADO'
           WHERE DOC = @0 AND INCLUIR = 1`,
          [document],
        );
        if (destinationWarehouse === 'T001') {
          await manager.query(
            `INSERT INTO dbo.INSUMO_HIST
               (SUC, LAB, ART, [DESC], CTDA, COLAB, COLAB_ID, FCND, DOC, IDPD)
             SELECT @1, clase.LAB, d.ART, d.[DESC],
                    CONVERT(DECIMAL(18,3), d.CTD),
                    COALESCE(
                      NULLIF(LTRIM(RTRIM(CONCAT(ISNULL(p.NOMB, ''), ' ',
                                                   ISNULL(p.APELP, ''), ' ',
                                                   ISNULL(p.APELM, '')))), ''),
                      LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
                    ),
                    LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))),
                    SYSDATETIME(), d.DOC, d.IDPD
             FROM dbo.TRASPASO_DET_ART d
             CROSS APPLY (
               SELECT TOP (1) LTRIM(RTRIM(j.DCLAS)) AS LAB
               FROM dbo.DAT_ART a
               INNER JOIN dbo.JRQ_CLAS j
                 ON TRY_CONVERT(FLOAT, a.CLAS) = j.CLAS
               WHERE a.SUC = @1
                 AND UPPER(LTRIM(RTRIM(a.ART))) = UPPER(LTRIM(RTRIM(d.ART)))
                 AND TRY_CONVERT(FLOAT, a.DEPA) = 3
                 AND TRY_CONVERT(FLOAT, a.SUBD) = 302
                 AND TRY_CONVERT(FLOAT, a.CLAS) IN (30201, 30202)
                 AND j.CLAS IN (30201, 30202)
               ORDER BY j.CLAS
             ) clase
             LEFT JOIN dbo.PV_OPV p
               ON LTRIM(RTRIM(CONVERT(NVARCHAR(50), p.IDOPV))) =
                  LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R)))
             WHERE d.DOC = @0
               AND d.INCLUIR = 1
               AND ISNULL(d.CTD, 0) > 0
               AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(50), d.USR_R))), '') IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1 FROM dbo.INSUMO_HIST h
                 WHERE h.DOC = d.DOC AND h.IDPD = d.IDPD
               )`,
            [document, destinationBranch],
          );
        }
      }

      if (workshopReceiverId) {
        await manager.query(
          `UPDATE dbo.TRASPASO_DET_ART SET USR_R = @1 WHERE DOC = @0`,
          [document, workshopReceiverId],
        );
      }

      const rows = await manager.query(
        `UPDATE dbo.TRASPASO_CTRL_DOCPRE
         SET ESTATUS = @1,
             FCNC = CASE WHEN @1 = 'COMPLETADO' THEN GETDATE() ELSE FCNC END
         OUTPUT INSERTED.DOC, INSERTED.FCND, INSERTED.FCNC, INSERTED.ESTATUS,
                INSERTED.CTD, INSERTED.IMP, INSERTED.DOC_ENT, INSERTED.DOC_SAL, INSERTED.CONF_ART,
                INSERTED.ALM_SAL, INSERTED.ALM_ENT, INSERTED.OBS, INSERTED.USR
         WHERE DOC = @0`,
        [document, target],
      );
      const descriptions: Record<string, (doc: string) => string> = {
        LIBERADO: (id) =>
          `La solicitud de traspaso ${id} fue liberada para su preparación.`,
        ENVIADO: (id) => `El traspaso ${id} fue enviado al almacén de destino.`,
        COMPLETADO: (id) =>
          `El traspaso ${id} fue contabilizado y actualizó las existencias de origen y destino.`,
        CANCELADO: (id) => `La solicitud de traspaso ${id} fue cancelada.`,
        RECHAZADO: (id) => `La solicitud de traspaso ${id} fue rechazada.`,
      };
      await this.registerHistory(
        manager,
        document,
        descriptions[target]?.(document) ??
          `El estatus de la solicitud ${document} cambió a ${target}.`,
      );
      return rows?.[0] ?? null;
    });
  }
}
