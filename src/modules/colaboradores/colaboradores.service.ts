import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { DataSource, In, Repository } from 'typeorm';
import { redactAuditSucursalTokens } from '../../common/redact-audit-sucursal-token';
import { HorarioEntity } from '../horarios/horario.entity';
import { IncidenciasVacacionesService } from '../incidencias-vacaciones/incidencias-vacaciones.service';
import { LogsAuditoriaEntity } from '../sucursales/logs-auditoria.entity';
import { SucursalEntity } from '../sucursales/sucursal.entity';
import { ColaboradorSucursalEntity } from './colaborador-sucursal.entity';
import { ColaboradorEntity } from './colaborador.entity';
import { CreateColaboradorDto } from './dto/create-colaborador.dto';
import { SaveNom035Dto } from './dto/save-nom035.dto';
import { UpdateColaboradorDto } from './dto/update-colaborador.dto';
import { UploadColaboradorDocumentoDto } from './dto/upload-colaborador-documento.dto';

type RequestContext = {
  actorId: number | null;
  ip: string | null;
};

type LinkedSucursal = {
  id: number;
  codigo: string;
  nombre: string;
};

type HorarioAsignacion = {
  horario_id: number;
  nombre: string;
  hora_entrada: string;
  hora_salida: string;
  prioridad: number;
  origen: 'PRINCIPAL' | 'ROTATIVO';
};

@Injectable()
export class ColaboradoresService {
  private readonly logger = new Logger(ColaboradoresService.name);
  private readonly nom035Secret = (
    process.env.NOM035_SECRET_KEY ??
    process.env.QR_SECRET_KEY ??
    'IOE_NOM035_SECRET'
  ).trim();

  constructor(
    @InjectRepository(ColaboradorEntity)
    private readonly colaboradoresRepo: Repository<ColaboradorEntity>,
    @InjectRepository(ColaboradorSucursalEntity)
    private readonly colabSucursalRepo: Repository<ColaboradorSucursalEntity>,
    @InjectRepository(HorarioEntity)
    private readonly horariosRepo: Repository<HorarioEntity>,
    @InjectRepository(SucursalEntity)
    private readonly sucursalesRepo: Repository<SucursalEntity>,
    @InjectRepository(LogsAuditoriaEntity)
    private readonly logsRepo: Repository<LogsAuditoriaEntity>,
    private readonly dataSource: DataSource,
    private readonly incidenciasVacacionesService: IncidenciasVacacionesService,
  ) {}

  async findAll(filters?: {
    sucursal_id?: number | null;
    departamento?: string | null;
    cargo?: string | null;
    search?: string | null;
  }) {
    try {
      await this.processExpiredContracts();

      const qb = this.colaboradoresRepo
        .createQueryBuilder('c')
        .leftJoinAndSelect('c.sucursal', 'sucursal')
        .leftJoinAndSelect('c.horario', 'horario')
        .orderBy('c.id', 'ASC');

      if (
        filters?.sucursal_id != null &&
        Number.isFinite(filters.sucursal_id)
      ) {
        qb.andWhere('c.sucursalId = :sucId', { sucId: filters.sucursal_id });
      }

      if ((filters?.departamento ?? '').trim().length > 0) {
        qb.andWhere(
          "UPPER(LTRIM(RTRIM(ISNULL(c.departamento, '')))) = :depto",
          {
            depto: filters!.departamento!.trim().toUpperCase(),
          },
        );
      }

      if ((filters?.cargo ?? '').trim().length > 0) {
        qb.andWhere("UPPER(LTRIM(RTRIM(ISNULL(c.cargo, '')))) = :cargo", {
          cargo: filters!.cargo!.trim().toUpperCase(),
        });
      }

      const searchTerm = (filters?.search ?? '').trim();
      if (searchTerm.length > 0) {
        const like = `%${searchTerm.toUpperCase()}%`;
        qb.andWhere(
          `(
            UPPER(c.nombre) LIKE :like OR
            UPPER(c.apellido) LIKE :like OR
            UPPER(ISNULL(c.apellidoPaterno, '')) LIKE :like OR
            UPPER(ISNULL(c.apellidoMaterno, '')) LIKE :like OR
            UPPER(ISNULL(c.idEmpleado, '')) LIKE :like
          )`,
          { like },
        );
      }

      const colaboradores = await qb.getMany();

      const ids = colaboradores
        .map((c) => c.id)
        .filter((value): value is number => Number.isFinite(value));

      const linkedMap = await this.loadLinkedSucursalesMap(ids);

      return colaboradores.map((row) => {
        const linked = linkedMap.get(row.id ?? 0) ?? [];
        const fullName = `${row.nombre ?? ''} ${row.apellido ?? ''}`.trim();
        const idEmpleado = this.resolveIdEmpleadoForRow(row);
        const hasPin = (row.pin ?? '').trim().length > 0;

        return {
          id: row.id,
          id_empleado: idEmpleado ?? '',
          pin: row.pin ?? '',
          nombre: row.nombre ?? '',
          apellido: row.apellido ?? '',
          apellido_paterno: row.apellidoPaterno ?? '',
          apellido_materno: row.apellidoMaterno ?? '',
          nombreCompleto: fullName,
          departamento: row.departamento ?? '',
          cargo: row.cargo ?? '',
          sucursal_id: row.sucursalId,
          sucursal_codigo: row.sucursal?.codigo ?? '',
          sucursal_nombre: row.sucursal?.nombre ?? '',
          sucursales_ids: linked.map((item) => item.id),
          sucursales: linked,
          estado: row.estado,
          rfc: row.rfc ?? '',
          curp: row.curp ?? '',
          nss: row.nss ?? '',
          jornada_tipo: row.jornadaTipo ?? 'DIURNA',
          estatus_contrato: row.estatusContrato ?? 'PLANTA',
          documentacion_completa: row.documentacionCompleta ?? false,
          horario_id: row.horarioId ?? null,
          horario_nombre: row.horario?.nombre ?? '',
          vencimiento_contrato: row.vencimientoContrato ?? null,
          has_pin: hasPin,
        };
      });
    } catch (error) {
      console.error('ERROR findAll colaboradores:', error);
      throw error;
    }
  }

  async listDistinctDepartamentos(): Promise<string[]> {
    const rows = await this.dataSource.query(`
      SELECT DISTINCT LTRIM(RTRIM(departamento)) AS departamento
      FROM dbo.COLABORADORES
      WHERE ISNULL(departamento, '') <> ''
      ORDER BY departamento ASC
    `);
    return ((rows as Record<string, unknown>[]) ?? [])
      .map((r) => String(r.departamento ?? r.DEPARTAMENTO ?? '').trim())
      .filter(Boolean);
  }

  async listDistinctCargos(departamento?: string | null): Promise<string[]> {
    const params: unknown[] = [];
    let deptFilter = '';
    if ((departamento ?? '').trim().length > 0) {
      deptFilter = " AND UPPER(LTRIM(RTRIM(ISNULL(departamento, '')))) = @0";
      params.push(departamento!.trim().toUpperCase());
    }
    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT LTRIM(RTRIM(cargo)) AS cargo
      FROM dbo.COLABORADORES
      WHERE ISNULL(cargo, '') <> ''${deptFilter}
      ORDER BY cargo ASC
    `,
      params,
    );
    return ((rows as Record<string, unknown>[]) ?? [])
      .map((r) => String(r.cargo ?? r.CARGO ?? '').trim())
      .filter(Boolean);
  }

  async getHorarioAssignments(colaboradorId: number) {
    const colaborador = await this.colaboradoresRepo.findOne({
      where: { id: colaboradorId },
      relations: { horario: true },
    });
    if (!colaborador) {
      throw new NotFoundException(`Colaborador ${colaboradorId} no existe`);
    }

    const assignments: HorarioAsignacion[] = [];
    const used = new Set<number>();

    if (colaborador.horarioId != null && colaborador.horario != null) {
      const horarioId = Number(colaborador.horarioId);
      used.add(horarioId);
      assignments.push({
        horario_id: horarioId,
        nombre: colaborador.horario.nombre ?? '',
        hora_entrada: colaborador.horario.horaEntrada ?? '00:00:00',
        hora_salida: colaborador.horario.horaSalida ?? '00:00:00',
        prioridad: 0,
        origen: 'PRINCIPAL',
      });
    }

    if (await this.colaboradorHorariosTableExists()) {
      const rows = await this.dataSource.query(
        `
        SELECT
          ch.horario_id,
          ISNULL(ch.prioridad, 1) AS prioridad,
          h.nombre,
          h.hora_entrada,
          h.hora_salida
        FROM dbo.COLABORADORES_HORARIOS ch
        INNER JOIN dbo.ATT_RULES_HORARIOS h
          ON h.id = ch.horario_id
        WHERE ch.colaborador_id = @0
          AND ISNULL(ch.activo, 1) = 1
        ORDER BY ISNULL(ch.prioridad, 1) ASC, ch.horario_id ASC;
        `,
        [colaboradorId],
      );

      for (const row of (rows as Record<string, unknown>[]) ?? []) {
        const horarioId = Number(row.horario_id ?? row.HORARIO_ID ?? 0);
        if (
          !Number.isFinite(horarioId) ||
          horarioId <= 0 ||
          used.has(horarioId)
        ) {
          continue;
        }

        assignments.push({
          horario_id: horarioId,
          nombre: String(row.nombre ?? row.NOMBRE ?? '').trim(),
          hora_entrada: String(
            row.hora_entrada ?? row.HORA_ENTRADA ?? '00:00:00',
          ).trim(),
          hora_salida: String(
            row.hora_salida ?? row.HORA_SALIDA ?? '00:00:00',
          ).trim(),
          prioridad: Number(row.prioridad ?? row.PRIORIDAD ?? 1),
          origen: 'ROTATIVO',
        });
        used.add(horarioId);
      }
    }

    return {
      colaborador_id: colaborador.id,
      id_empleado: this.resolveIdEmpleadoForRow(colaborador),
      nombre:
        `${colaborador.nombre ?? ''} ${colaborador.apellido ?? ''}`.trim(),
      total_horarios: assignments.length,
      asignaciones: assignments,
    };
  }

  async create(dto: CreateColaboradorDto, ctx: RequestContext) {
    try {
      const sucursalId = this.normalizePositiveIntString(
        dto.sucursal_id,
        'sucursal_id',
      );
      const horarioId = this.normalizePositiveIntString(
        dto.horario_id,
        'horario_id',
      );

      const incomingPinRaw = String(dto.pin ?? '').trim();
      const pinMasked = incomingPinRaw === '••••';
      const plainPin = pinMasked ? null : this.normalizePin(incomingPinRaw);
      const idEmpleado = this.normalizeEmpleadoId(dto.id_empleado);
      const nombre = this.fitVarchar(
        this.normalizeHumanText(dto.nombre, 100),
        100,
      );
      const apellido = this.fitVarchar(
        this.normalizeHumanText(dto.apellido, 100),
        100,
      );
      const apellidoPaterno = dto.apellido_paterno
        ? this.fitVarchar(
            this.normalizeHumanText(dto.apellido_paterno, 100),
            100,
          )
        : null;
      const apellidoMaterno = dto.apellido_materno
        ? this.fitVarchar(
            this.normalizeHumanText(dto.apellido_materno, 100),
            100,
          )
        : null;
      const departamento = this.fitVarchar(
        this.normalizeHumanTextOrNull(dto.departamento, 100),
        100,
      );
      const cargo = this.fitVarchar(
        this.normalizeHumanTextOrNull(dto.cargo, 100),
        100,
      );
      const rfc = this.normalizeUpperTextOrNull(dto.rfc, 13);
      const curp = this.normalizeUpperTextOrNull(dto.curp, 18);
      const nss = this.normalizeDigitsOrNull(dto.nss, 11);
      const jornadaTipo = this.normalizeJornadaTipo(dto.jornada_tipo);
      const estatusContrato = this.normalizeEstatusContrato(
        dto.estatus_contrato,
      );

      await this.ensureSucursalExists(sucursalId);
      await this.ensureHorarioExists(horarioId);

      const current = await this.colaboradoresRepo.findOne({
        where: { idEmpleado },
        relations: { sucursal: true, horario: true },
      });

      const pinStorage = plainPin == null ? null : await this.hashPin(plainPin);
      const linkedIds = this.normalizeLinkedSucursales(
        sucursalId,
        dto.sucursales_ids,
      );
      await this.ensureSucursalesExist(linkedIds);

      let saved: ColaboradorEntity;
      let created = false;
      if (current) {
        if (plainPin != null && pinStorage != null) {
          await this.assertPinUnique(plainPin, current.id);
          current.pin = pinStorage;
        }
        current.nombre = nombre;
        current.apellido = apellido;
        current.apellidoPaterno = apellidoPaterno;
        current.apellidoMaterno = apellidoMaterno;
        current.departamento = departamento;
        current.cargo = cargo;
        current.sucursalId = sucursalId;
        current.estado = dto.estado ?? current.estado ?? true;
        current.rfc = rfc;
        current.curp = curp;
        current.nss = nss;
        current.jornadaTipo = jornadaTipo;
        current.estatusContrato = estatusContrato;
        current.documentacionCompleta =
          dto.documentacion_completa ?? current.documentacionCompleta ?? false;
        current.horarioId = horarioId;
        current.vencimientoContrato =
          dto.vencimiento_contrato ?? current.vencimientoContrato ?? null;
        saved = await this.colaboradoresRepo.save(current);
      } else {
        if (plainPin == null || pinStorage == null) {
          throw new BadRequestException('PIN requerido para crear colaborador');
        }
        await this.assertPinUnique(plainPin);
        created = true;
        const entity = this.colaboradoresRepo.create({
          pin: pinStorage,
          idEmpleado,
          nombre,
          apellido,
          apellidoPaterno,
          apellidoMaterno,
          departamento,
          cargo,
          sucursalId,
          estado: dto.estado ?? true,
          rfc,
          curp,
          nss,
          jornadaTipo,
          estatusContrato,
          documentacionCompleta: dto.documentacion_completa ?? false,
          horarioId,
          vencimientoContrato: dto.vencimiento_contrato ?? null,
        });
        saved = await this.colaboradoresRepo.save(entity);
      }

      await this.syncUsuarioIdentity(
        saved,
        plainPin,
        created ? (dto.rol ?? 'TRABAJADOR') : dto.rol,
      );

      await this.saveLinkedSucursales(saved.id ?? 0, linkedIds);

      await this.logAuditEvent({
        adminId: ctx.actorId,
        accion: created ? 'CREATE' : 'UPSERT_UPDATE',
        ip: ctx.ip,
        detalles: {
          colaboradorId: saved.id,
          id_empleado: idEmpleado,
          sucursalId: saved.sucursalId,
          horarioId: saved.horarioId,
          linkedIds,
        },
      });

      return {
        created,
        data: {
          id: saved.id,
          id_empleado: saved.idEmpleado ?? idEmpleado,
          nombre: saved.nombre,
          apellido: saved.apellido,
          departamento: saved.departamento ?? null,
          cargo: saved.cargo ?? null,
          sucursal_id: saved.sucursalId,
          sucursales_ids: linkedIds,
          estado: saved.estado,
          rfc: saved.rfc,
          curp: saved.curp,
          nss: saved.nss,
          jornada_tipo: saved.jornadaTipo,
          estatus_contrato: saved.estatusContrato,
          documentacion_completa: saved.documentacionCompleta,
          horario_id: saved.horarioId,
          vencimiento_contrato: saved.vencimientoContrato,
        },
      };
    } catch (error) {
      this.throwSqlAwareError(
        error,
        'No se pudo guardar colaborador en SQL Server',
      );
    }
  }

  async update(id: number, dto: UpdateColaboradorDto, ctx: RequestContext) {
    const current = await this.colaboradoresRepo.findOne({
      where: { id },
      relations: { sucursal: true, horario: true },
    });

    if (!current) {
      throw new NotFoundException(`Colaborador ${id} no existe`);
    }

    try {
      const previousEstado = current.estado ?? true;

      const pinPatchRaw =
        dto.pin !== undefined ? String(dto.pin).trim() : undefined;
      if (
        pinPatchRaw !== undefined &&
        pinPatchRaw.length > 0 &&
        pinPatchRaw !== '••••'
      ) {
        const pin = this.normalizePin(pinPatchRaw);
        const sameAsCurrent = await this.verifyPin(pin, current.pin ?? '');
        if (!sameAsCurrent) {
          await this.assertPinUnique(pin, current.id);
          current.pin = await this.hashPin(pin);
        }
      }

      if (dto.id_empleado !== undefined) {
        const idEmpleado = await this.resolveIdEmpleado(dto.id_empleado);
        await this.assertIdEmpleadoUnique(idEmpleado, current.id);
        current.idEmpleado = idEmpleado;
      }

      if (dto.nombre !== undefined) {
        current.nombre = this.fitVarchar(
          this.normalizeHumanText(dto.nombre, 100),
          100,
        );
      }

      if (dto.apellido !== undefined) {
        current.apellido = this.fitVarchar(
          this.normalizeHumanText(dto.apellido, 100),
          100,
        );
      }

      if (dto.departamento !== undefined) {
        current.departamento = this.fitVarchar(
          this.normalizeHumanTextOrNull(dto.departamento, 100),
          100,
        );
      }

      if (dto.cargo !== undefined) {
        current.cargo = this.fitVarchar(
          this.normalizeHumanTextOrNull(dto.cargo, 100),
          100,
        );
      }

      if (dto.sucursal_id !== undefined) {
        const sucursalId = this.normalizePositiveIntString(
          dto.sucursal_id,
          'sucursal_id',
        );
        await this.ensureSucursalExists(sucursalId);
        current.sucursalId = sucursalId;
      }

      if (dto.horario_id !== undefined) {
        const horarioId = this.normalizePositiveIntString(
          dto.horario_id,
          'horario_id',
        );
        await this.ensureHorarioExists(horarioId);
        current.horarioId = horarioId;
      }

      if (dto.vencimiento_contrato !== undefined) {
        current.vencimientoContrato = dto.vencimiento_contrato ?? null;
      }

      if (dto.estado !== undefined) {
        current.estado = dto.estado;
      }

      if (dto.rfc !== undefined) {
        current.rfc = this.normalizeUpperTextOrNull(dto.rfc, 13);
      }

      if (dto.curp !== undefined) {
        current.curp = this.normalizeUpperTextOrNull(dto.curp, 18);
      }

      if (dto.nss !== undefined) {
        current.nss = this.normalizeDigitsOrNull(dto.nss, 11);
      }

      if (dto.jornada_tipo !== undefined) {
        current.jornadaTipo = this.normalizeJornadaTipo(dto.jornada_tipo);
      }

      if (dto.estatus_contrato !== undefined) {
        current.estatusContrato = this.normalizeEstatusContrato(
          dto.estatus_contrato,
        );
      }

      if (dto.documentacion_completa !== undefined) {
        current.documentacionCompleta = dto.documentacion_completa;
      }

      const currentLinkedIds =
        dto.sucursales_ids ??
        (await this.getLinkedSucursalIds(current.id ?? 0));
      const linkedCandidateIds = this.normalizeLinkedSucursales(
        current.sucursalId,
        currentLinkedIds,
      );
      await this.ensureSucursalesExist(linkedCandidateIds);

      const saved = await this.colaboradoresRepo.save(current);
      const currentPin =
        pinPatchRaw !== undefined &&
        pinPatchRaw.length > 0 &&
        pinPatchRaw !== '••••'
          ? this.normalizePin(pinPatchRaw)
          : null;
      await this.syncUsuarioIdentity(
        saved,
        currentPin,
        dto.rol,
      );
      await this.saveLinkedSucursales(saved.id ?? 0, linkedCandidateIds);

      await this.logAuditEvent({
        adminId: ctx.actorId,
        accion: 'UPDATE',
        ip: ctx.ip,
        detalles: {
          colaboradorId: saved.id,
          id_empleado: saved.idEmpleado,
          previousEstado,
          currentEstado: saved.estado,
          linkedIds: linkedCandidateIds,
        },
      });

      return {
        ok: true,
        id: saved.id,
        id_empleado: saved.idEmpleado ?? null,
        nombre: saved.nombre,
        apellido: saved.apellido,
        departamento: saved.departamento ?? null,
        cargo: saved.cargo ?? null,
        estado: saved.estado,
        sucursal_id: saved.sucursalId,
        sucursales_ids: linkedCandidateIds,
        rfc: saved.rfc,
        curp: saved.curp,
        nss: saved.nss,
        jornada_tipo: saved.jornadaTipo,
        estatus_contrato: saved.estatusContrato,
        documentacion_completa: saved.documentacionCompleta,
      };
    } catch (error) {
      this.throwSqlAwareError(
        error,
        'No se pudo actualizar colaborador en SQL Server',
      );
    }
  }

  async remove(id: number, hardDelete: boolean, ctx: RequestContext) {
    const current = await this.colaboradoresRepo.findOne({
      where: { id },
    });
    if (!current) {
      throw new NotFoundException(`Colaborador ${id} no existe`);
    }

    if (hardDelete) {
      try {
        await this.dataSource.transaction(async (manager) => {
          const username = `COLAB_${id}`;
          const mail = `colab.${id}@ioe.local`;
          await manager.query(
            `
            DELETE FROM dbo.USUARIO
            WHERE IDUSUARIO = @0 OR USERNAME = @1 OR MAIL = @2;
            `,
            [id, username, mail],
          );

          await manager.delete(ColaboradorSucursalEntity, {
            colaboradorId: id,
          });
          await manager.delete(ColaboradorEntity, { id });
        });
      } catch (error) {
        const code = this.extractSqlErrorCode(error);
        if (
          code === 547 ||
          String(error ?? '')
            .toLowerCase()
            .includes('foreign key')
        ) {
          throw new ConflictException(
            'No se puede eliminar el colaborador porque tiene historial vinculado.',
          );
        }
        this.throwSqlAwareError(error, 'No se pudo eliminar colaborador');
      }

      await this.logAuditEvent({
        adminId: ctx.actorId,
        accion: 'DELETE_HARD',
        ip: ctx.ip,
        detalles: {
          colaboradorId: id,
          id_empleado: this.resolveIdEmpleadoForRow(current),
        },
      });

      return {
        ok: true,
        id,
        hardDelete: true,
      };
    }

    current.estado = false;
    const saved = await this.colaboradoresRepo.save(current);

    await this.logAuditEvent({
      adminId: ctx.actorId,
      accion: 'DELETE_LOGICAL',
      ip: ctx.ip,
      detalles: {
        colaboradorId: id,
        id_empleado: this.resolveIdEmpleadoForRow(current),
      },
    });

    return {
      ok: true,
      id,
      hardDelete: false,
      estado: saved.estado,
    };
  }

  async saveNom035Respuesta(
    colaboradorId: number,
    dto: SaveNom035Dto,
    ctx: RequestContext,
  ) {
    const colaborador = await this.colaboradoresRepo.findOne({
      where: { id: colaboradorId },
    });
    if (!colaborador) {
      throw new NotFoundException(`Colaborador ${colaboradorId} no existe`);
    }
    if (!(await this.nom035TableExists())) {
      throw new BadRequestException(
        'No existe ATT_NOM035_RESPUESTAS. Ejecuta script 128_LFT_NOM035_EXPEDIENTE.sql',
      );
    }

    const p1 = this.encryptNom035(this.normalizeLikert(dto.p1, 'p1'));
    const p2 = this.encryptNom035(this.normalizeLikert(dto.p2, 'p2'));
    const p3 = this.encryptNom035(this.normalizeLikert(dto.p3, 'p3'));
    const comentario = this.encryptNom035(
      this.normalizeHumanText(dto.comentario ?? '', 1000),
    );

    const rows = await this.dataSource.query(
      `
      INSERT INTO dbo.ATT_NOM035_RESPUESTAS (
        colaborador_id,
        fecha,
        p1,
        p2,
        p3,
        comentario
      )
      OUTPUT INSERTED.id, INSERTED.fecha
      VALUES (@0, GETDATE(), @1, @2, @3, @4);
      `,
      [colaboradorId, p1, p2, p3, comentario],
    );

    const inserted = rows?.[0] ?? null;

    await this.logAuditEvent({
      adminId: ctx.actorId,
      accion: 'NOM035_RESPUESTA_CREATE',
      ip: ctx.ip,
      detalles: {
        colaboradorId,
        id_empleado: this.resolveIdEmpleadoForRow(colaborador),
        responseId: inserted?.id ?? inserted?.ID ?? null,
      },
    });

    return {
      ok: true,
      id: Number(inserted?.id ?? inserted?.ID ?? 0),
      fecha: inserted?.fecha ?? inserted?.FECHA ?? new Date().toISOString(),
    };
  }

  async listNom035Respuestas(colaboradorId: number, limitRaw = 30) {
    const colaborador = await this.colaboradoresRepo.findOne({
      where: { id: colaboradorId },
    });
    if (!colaborador) {
      throw new NotFoundException(`Colaborador ${colaboradorId} no existe`);
    }
    if (!(await this.nom035TableExists())) {
      return {
        ok: true,
        total: 0,
        rows: [],
      };
    }

    const limit = Math.min(
      200,
      Math.max(1, Math.trunc(Number(limitRaw) || 30)),
    );
    const rows = await this.dataSource.query(
      `
      SELECT TOP (${limit})
        id,
        colaborador_id,
        fecha,
        p1,
        p2,
        p3,
        comentario
      FROM dbo.ATT_NOM035_RESPUESTAS
      WHERE colaborador_id = @0
      ORDER BY fecha DESC, id DESC;
      `,
      [colaboradorId],
    );

    const mapped = ((rows as Record<string, unknown>[]) ?? []).map((row) => {
      const p1 = this.decryptNom035(String(row.p1 ?? row.P1 ?? ''));
      const p2 = this.decryptNom035(String(row.p2 ?? row.P2 ?? ''));
      const p3 = this.decryptNom035(String(row.p3 ?? row.P3 ?? ''));
      const comentarioRaw = this.decryptNom035(
        String(row.comentario ?? row.COMENTARIO ?? ''),
      );
      return {
        id: Number(row.id ?? row.ID ?? 0),
        colaborador_id: Number(
          row.colaborador_id ?? row.COLABORADOR_ID ?? colaboradorId,
        ),
        fecha: row.fecha ?? row.FECHA ?? null,
        p1: Number(p1 || 0),
        p2: Number(p2 || 0),
        p3: Number(p3 || 0),
        comentario: comentarioRaw.length ? comentarioRaw : null,
      };
    });

    return {
      ok: true,
      total: mapped.length,
      rows: mapped,
    };
  }

  async listDocumentos(colaboradorId: number) {
    const colaborador = await this.colaboradoresRepo.findOne({
      where: { id: colaboradorId },
    });
    if (!colaborador) {
      throw new NotFoundException(`Colaborador ${colaboradorId} no existe`);
    }
    if (!(await this.colaboradoresDocumentosTableExists())) {
      return {
        ok: true,
        total: 0,
        rows: [],
      };
    }

    const rows = await this.dataSource.query(
      `
      SELECT
        id,
        colaborador_id,
        tipo_doc,
        file_name,
        mime_type,
        file_url,
        uploaded_by,
        uploaded_at
      FROM dbo.COLABORADORES_DOCUMENTOS
      WHERE colaborador_id = @0
      ORDER BY uploaded_at DESC, id DESC;
      `,
      [colaboradorId],
    );

    return {
      ok: true,
      total: Array.isArray(rows) ? rows.length : 0,
      rows: rows ?? [],
    };
  }

  async uploadDocumento(
    colaboradorId: number,
    dto: UploadColaboradorDocumentoDto,
    file: Express.Multer.File | undefined,
    ctx: RequestContext,
  ) {
    const colaborador = await this.colaboradoresRepo.findOne({
      where: { id: colaboradorId },
    });
    if (!colaborador) {
      throw new NotFoundException(`Colaborador ${colaboradorId} no existe`);
    }
    if (!(await this.colaboradoresDocumentosTableExists())) {
      throw new BadRequestException(
        'No existe COLABORADORES_DOCUMENTOS. Ejecuta script 128_LFT_NOM035_EXPEDIENTE.sql',
      );
    }
    if (file == null || !file.buffer || !file.buffer.length) {
      throw new BadRequestException('Archivo requerido');
    }

    const tipoDoc = this.normalizeTipoDocumento(dto.tipo_doc);
    const ext = this.resolveSafeExtension(file.originalname);
    const uploadDir = path.resolve(
      process.cwd(),
      'uploads',
      'colaboradores',
      String(colaboradorId),
    );
    mkdirSync(uploadDir, { recursive: true });

    const randomSuffix = randomBytes(4).toString('hex');
    const savedFileName = `${tipoDoc.toLowerCase()}-${Date.now()}-${randomSuffix}${ext}`;
    const absPath = path.join(uploadDir, savedFileName);
    writeFileSync(absPath, file.buffer);

    const publicUrl = `/uploads/colaboradores/${colaboradorId}/${savedFileName}`;

    const rows = await this.dataSource.query(
      `
      INSERT INTO dbo.COLABORADORES_DOCUMENTOS (
        colaborador_id,
        tipo_doc,
        file_name,
        mime_type,
        file_url,
        uploaded_by,
        uploaded_at
      )
      OUTPUT INSERTED.id, INSERTED.tipo_doc, INSERTED.file_url, INSERTED.uploaded_at
      VALUES (
        @0, @1, @2, @3, @4, @5, GETDATE()
      );
      `,
      [
        colaboradorId,
        tipoDoc,
        savedFileName,
        String(file.mimetype ?? '').trim() || null,
        publicUrl,
        ctx.actorId ?? null,
      ],
    );

    const docCompleta = await this.refreshDocumentacionCompleta(colaboradorId);

    await this.logAuditEvent({
      adminId: ctx.actorId,
      accion: 'UPLOAD_DOCUMENTO_COLABORADOR',
      ip: ctx.ip,
      detalles: {
        colaboradorId,
        id_empleado: this.resolveIdEmpleadoForRow(colaborador),
        tipoDoc,
        fileName: savedFileName,
        url: publicUrl,
      },
    });

    return {
      ok: true,
      documentacion_completa: docCompleta,
      item: rows?.[0] ?? null,
    };
  }

  private async processExpiredContracts() {
    const expired = await this.colaboradoresRepo
      .createQueryBuilder('c')
      .where('c.estado = :estado', { estado: true })
      .andWhere('c.vencimientoContrato IS NOT NULL')
      .andWhere('c.vencimientoContrato < CAST(GETDATE() AS date)')
      .getMany();

    if (!expired.length) return;

    for (const colaborador of expired) {
      colaborador.estado = false;
      await this.colaboradoresRepo.save(colaborador);

      await this.logAuditEvent({
        adminId: null,
        accion: 'AUTO_DELETE_USER_EXPIRED',
        ip: null,
        detalles: {
          colaboradorId: colaborador.id,
          id_empleado: this.resolveIdEmpleadoForRow(colaborador),
          vencimiento: colaborador.vencimientoContrato,
        },
      });
    }
  }

  private async saveLinkedSucursales(
    colaboradorId: number,
    sucursalIds: number[],
  ) {
    if (!Number.isFinite(colaboradorId) || colaboradorId <= 0) return;
    if (!(await this.colaboradorSucursalesTableExists())) return;

    const uniqueIds = [...new Set(sucursalIds.filter((id) => id > 0))];

    await this.colabSucursalRepo.delete({ colaboradorId });

    if (!uniqueIds.length) return;

    const payload = uniqueIds.map((sucursalId) =>
      this.colabSucursalRepo.create({ colaboradorId, sucursalId }),
    );
    await this.colabSucursalRepo.save(payload);
  }

  private async getLinkedSucursalIds(colaboradorId: number) {
    if (!Number.isFinite(colaboradorId) || colaboradorId <= 0) return [];
    if (!(await this.colaboradorSucursalesTableExists())) return [];

    const rows = await this.colabSucursalRepo.find({
      where: { colaboradorId },
    });
    return [
      ...new Set(rows.map((r) => Number(r.sucursalId)).filter((v) => v > 0)),
    ];
  }

  private async loadLinkedSucursalesMap(colaboradorIds: number[]) {
    const map = new Map<number, LinkedSucursal[]>();
    if (!colaboradorIds.length) return map;
    if (!(await this.colaboradorSucursalesTableExists())) return map;

    const rows = await this.colabSucursalRepo.find({
      where: { colaboradorId: In(colaboradorIds) },
      relations: { sucursal: true },
      order: { sucursalId: 'ASC' },
    });

    for (const row of rows) {
      const colaboradorId = Number(row.colaboradorId ?? 0);
      const sucursalId = Number(row.sucursalId ?? 0);
      if (colaboradorId <= 0 || sucursalId <= 0) continue;

      const bucket = map.get(colaboradorId) ?? [];
      if (!bucket.some((item) => item.id === sucursalId)) {
        bucket.push({
          id: sucursalId,
          codigo: row.sucursal?.codigo ?? '',
          nombre: row.sucursal?.nombre ?? '',
        });
      }
      map.set(colaboradorId, bucket);
    }

    return map;
  }

  private normalizeLinkedSucursales(
    primarySucursalId: number | undefined,
    extraSucursalIds: number[] | undefined,
  ) {
    const ids = [
      Number(primarySucursalId ?? 0),
      ...(extraSucursalIds ?? []).map((value) => Number(value)),
    ]
      .filter((value) => Number.isFinite(value) && value > 0)
      .map((value) => Math.trunc(value));

    return [...new Set(ids)];
  }

  private async resolveSucursalesByIds(ids: number[]) {
    const uniqueIds = [...new Set(ids.filter((id) => id > 0))];
    if (!uniqueIds.length) return new Map<number, SucursalEntity>();

    const rows = await this.sucursalesRepo.find({
      where: { id: In(uniqueIds) },
    });
    const map = new Map<number, SucursalEntity>();
    for (const row of rows) {
      if (row.id != null) map.set(row.id, row);
    }
    return map;
  }

  private async ensureSucursalExists(id: number) {
    const exists = await this.sucursalesRepo.exist({ where: { id } });
    if (!exists) {
      throw new NotFoundException(`Sucursal ${id} no existe en SUCURSALES`);
    }
  }

  private async ensureSucursalesExist(ids: number[]) {
    const map = await this.resolveSucursalesByIds(ids);
    const missing = ids.filter((id) => !map.has(id));
    if (missing.length) {
      throw new NotFoundException(
        `Sucursales no existen: ${missing.join(', ')}`,
      );
    }
  }

  private async ensureHorarioExists(id: number) {
    const exists = await this.horariosRepo.exist({ where: { id } });
    if (!exists) {
      throw new NotFoundException(`Horario ${id} no existe en HORARIOS`);
    }
  }

  private async colaboradorSucursalesTableExists() {
    const rows = await this.dataSource.query(
      `
      SELECT CASE WHEN OBJECT_ID('dbo.COLABORADORES_SUCURSALES', 'U') IS NULL THEN 0 ELSE 1 END AS EXISTS_FLAG
      `,
    );
    const value = Number(rows?.[0]?.EXISTS_FLAG ?? rows?.[0]?.exists_flag ?? 0);
    return value === 1;
  }

  private async colaboradorHorariosTableExists() {
    const rows = await this.dataSource.query(
      `
      SELECT CASE WHEN OBJECT_ID('dbo.COLABORADORES_HORARIOS', 'U') IS NULL THEN 0 ELSE 1 END AS EXISTS_FLAG
      `,
    );
    const value = Number(rows?.[0]?.EXISTS_FLAG ?? rows?.[0]?.exists_flag ?? 0);
    return value === 1;
  }

  private async nom035TableExists() {
    const rows = await this.dataSource.query(
      `
      SELECT CASE WHEN OBJECT_ID('dbo.ATT_NOM035_RESPUESTAS', 'U') IS NULL THEN 0 ELSE 1 END AS EXISTS_FLAG
      `,
    );
    const value = Number(rows?.[0]?.EXISTS_FLAG ?? rows?.[0]?.exists_flag ?? 0);
    return value === 1;
  }

  private async colaboradoresDocumentosTableExists() {
    const rows = await this.dataSource.query(
      `
      SELECT CASE WHEN OBJECT_ID('dbo.COLABORADORES_DOCUMENTOS', 'U') IS NULL THEN 0 ELSE 1 END AS EXISTS_FLAG
      `,
    );
    const value = Number(rows?.[0]?.EXISTS_FLAG ?? rows?.[0]?.exists_flag ?? 0);
    return value === 1;
  }

  private normalizeTipoDocumento(value: unknown): 'RFC' | 'CURP' | 'NSS' {
    const normalized = this.normalizeUpperNullable(value) ?? '';
    if (normalized === 'RFC' || normalized === 'CURP' || normalized === 'NSS') {
      return normalized;
    }
    throw new BadRequestException('tipo_doc inválido');
  }

  private resolveSafeExtension(fileName: string) {
    const ext = path.extname(String(fileName ?? '').trim()).toLowerCase();
    const allow = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);
    if (allow.has(ext)) return ext;
    return '.bin';
  }

  private async refreshDocumentacionCompleta(colaboradorId: number) {
    if (!(await this.colaboradoresDocumentosTableExists())) return false;

    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT UPPER(LTRIM(RTRIM(ISNULL(tipo_doc, '')))) AS tipo_doc
      FROM dbo.COLABORADORES_DOCUMENTOS
      WHERE colaborador_id = @0;
      `,
      [colaboradorId],
    );

    const tipos = new Set(
      ((rows as Record<string, unknown>[]) ?? [])
        .map(
          (row) =>
            this.normalizeUpperNullable(row.tipo_doc ?? row.TIPO_DOC) ?? '',
        )
        .filter((value) => value.length > 0),
    );

    const completa = tipos.has('RFC') && tipos.has('CURP') && tipos.has('NSS');

    await this.colaboradoresRepo.update(
      { id: colaboradorId },
      { documentacionCompleta: completa },
    );
    return completa;
  }

  private normalizePositiveIntString(raw: unknown, field: string) {
    const value = String(raw ?? '').trim();
    if (!/^[1-9][0-9]*$/.test(value)) {
      throw new BadRequestException(`${field} debe ser entero positivo`);
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new BadRequestException(`${field} inválido`);
    }
    return Math.trunc(parsed);
  }

  private throwSqlAwareError(error: unknown, fallback: string): never {
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof NotFoundException
    ) {
      throw error;
    }

    const message =
      error instanceof Error ? error.message : String(error ?? fallback);
    const sqlCode = this.extractSqlErrorCode(error);
    if (sqlCode === 2601 || sqlCode === 2627) {
      throw new ConflictException('Registro duplicado');
    }
    if (
      String(message)
        .toLowerCase()
        .includes('string or binary data would be truncated')
    ) {
      throw new BadRequestException(
        'Error de Base de Datos: El PIN o los datos son demasiado largos para la columna actual.',
      );
    }
    this.logger.error(`${fallback}: ${message}`);
    throw new InternalServerErrorException(`${fallback}: ${message}`);
  }

  private extractSqlErrorCode(error: unknown): number | null {
    const source = error as Record<string, unknown> | null;
    const candidates = [
      source?.['number'],
      source?.['code'],
      source?.['errno'],
      (source?.['originalError'] as Record<string, unknown> | undefined)?.[
        'number'
      ],
      (source?.['driverError'] as Record<string, unknown> | undefined)?.[
        'number'
      ],
      (source?.['driverError'] as Record<string, unknown> | undefined)?.[
        'code'
      ],
    ];
    for (const finalValue of candidates) {
      const parsed = Number(finalValue);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  }

  private normalizePin(raw: string) {
    const normalized = String(raw ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');

    if (!normalized.length) {
      throw new ConflictException('PIN inválido');
    }
    return normalized.substring(0, 30);
  }

  private fitVarchar(value: unknown, max: number) {
    const text = String(value ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!text.length) return '';
    return text.length > max ? text.substring(0, max) : text;
  }

  private normalizeEmpleadoId(raw: string) {
    const normalized = String(raw ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    if (!normalized.length) {
      throw new BadRequestException('ID de empleado inválido');
    }
    return normalized.substring(0, 40);
  }

  private normalizeHumanTextOrNull(raw: unknown, max: number) {
    const text = this.normalizeHumanText(raw, max);
    return text.length ? text : null;
  }

  private resolveIdEmpleadoForRow(colaborador: ColaboradorEntity) {
    const current = String(colaborador.idEmpleado ?? '').trim();
    if (current.length) {
      return this.normalizeEmpleadoId(current);
    }
    const fallbackId = Number(colaborador.id ?? 0);
    if (Number.isFinite(fallbackId) && fallbackId > 0) {
      return `MAT-${Math.trunc(fallbackId)}`;
    }
    return `MAT-${Date.now()}`;
  }

  private async resolveIdEmpleado(raw: unknown) {
    const candidate = String(raw ?? '').trim();
    if (candidate.length) {
      return this.normalizeEmpleadoId(candidate);
    }

    for (let i = 0; i < 30; i += 1) {
      const randomPart = Math.floor(100000 + Math.random() * 900000);
      const idEmpleado = `MAT-${new Date().getFullYear()}-${randomPart}`;
      const exists = await this.colaboradoresRepo.exist({
        where: { idEmpleado },
      });
      if (!exists) return idEmpleado;
    }

    throw new ConflictException(
      'No se pudo autogenerar matrícula única. Reintenta.',
    );
  }

  private async assertIdEmpleadoUnique(
    idEmpleado: string,
    ignoreId?: number | null,
  ) {
    const found = await this.colaboradoresRepo.findOne({
      where: { idEmpleado },
      select: { id: true, idEmpleado: true },
    });
    if (found && Number(found.id ?? 0) !== Number(ignoreId ?? 0)) {
      throw new ConflictException(`ID de empleado ${idEmpleado} ya existe`);
    }
  }

  private isBcryptHash(value: string) {
    return /^\$2[aby]\$[0-9]{2}\$/.test(String(value ?? '').trim());
  }

  private async hashPin(pin: string) {
    const normalized = this.normalizePin(pin);
    return bcrypt.hash(normalized, 10);
  }

  private async verifyPin(candidate: string, stored: string) {
    const safeCandidate = this.normalizePin(candidate);
    const safeStored = String(stored ?? '').trim();
    if (!safeStored.length) return false;
    if (!this.isBcryptHash(safeStored)) return false;
    return bcrypt.compare(safeCandidate, safeStored);
  }

  private async findColaboradorByPin(pinRaw: string) {
    const candidate = this.normalizePin(pinRaw);
    const rows = await this.colaboradoresRepo.find({
      select: {
        id: true,
        pin: true,
        sucursalId: true,
      },
      order: { id: 'ASC' },
    });

    for (const row of rows) {
      if (await this.verifyPin(candidate, row.pin ?? '')) {
        return row;
      }
    }

    return null;
  }

  private async assertPinUnique(pin: string, ignoreId?: number | null) {
    const found = await this.findColaboradorByPin(pin);
    if (found && Number(found.id ?? 0) !== Number(ignoreId ?? 0)) {
      throw new ConflictException('PIN ya existe');
    }
  }

  private normalizeHumanText(raw: unknown, max: number) {
    const text = String(raw ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    return text.length > max ? text.substring(0, max) : text;
  }

  private normalizeUpperTextOrNull(raw: unknown, max: number) {
    const text = String(raw ?? '')
      .trim()
      .toUpperCase();
    if (!text.length) return null;
    return text.substring(0, max);
  }

  private normalizeDigitsOrNull(raw: unknown, max: number) {
    const digits = String(raw ?? '')
      .trim()
      .replace(/[^0-9]/g, '');
    if (!digits.length) return null;
    return digits.substring(0, max);
  }

  private normalizeJornadaTipo(
    value: unknown,
  ): 'DIURNA' | 'NOCTURNA' | 'MIXTA' {
    const normalized = this.normalizeUpperNullable(value) ?? 'DIURNA';
    if (normalized === 'NOCTURNA') return 'NOCTURNA';
    if (normalized === 'MIXTA') return 'MIXTA';
    return 'DIURNA';
  }

  private normalizeEstatusContrato(
    value: unknown,
  ): 'PRUEBA_30' | 'PRUEBA_90' | 'PLANTA' | 'BAJA' {
    const normalized = this.normalizeUpperNullable(value) ?? 'PLANTA';
    if (normalized === 'PRUEBA_30') return 'PRUEBA_30';
    if (normalized === 'PRUEBA_90') return 'PRUEBA_90';
    if (normalized === 'BAJA') return 'BAJA';
    return 'PLANTA';
  }

  private normalizeLikert(value: unknown, field: string) {
    const numeric = Math.trunc(Number(value));
    if (!Number.isFinite(numeric) || numeric < 1 || numeric > 5) {
      throw new BadRequestException(`${field} debe ser un entero entre 1 y 5`);
    }
    return String(numeric);
  }

  private encryptNom035(value: string) {
    const text = String(value ?? '');
    const iv = randomBytes(12);
    const key = createHash('sha256').update(this.nom035Secret).digest();
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(text, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decryptNom035(value: string) {
    const raw = String(value ?? '').trim();
    if (!raw.length) return '';
    if (!raw.startsWith('v1:')) {
      return raw;
    }

    const [, iv64, tag64, data64] = raw.split(':');
    if (!iv64 || !tag64 || !data64) {
      this.logger.warn('NOM035 payload cifrado inválido');
      return '';
    }

    try {
      const key = createHash('sha256').update(this.nom035Secret).digest();
      const iv = Buffer.from(iv64, 'base64');
      const tag = Buffer.from(tag64, 'base64');
      const encrypted = Buffer.from(data64, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const output = Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
      ]);
      return output.toString('utf8');
    } catch (error) {
      this.logger.warn(`No se pudo descifrar payload NOM035: ${String(error)}`);
      return '';
    }
  }

  private async syncUsuarioIdentity(
    colaborador: ColaboradorEntity,
    plainPin: string | null,
    requestedRoleRaw?: string | null,
  ): Promise<void> {
    const colaboradorId = Number(colaborador.id ?? 0);
    if (!Number.isFinite(colaboradorId) || colaboradorId <= 0) {
      throw new InternalServerErrorException(
        'No se pudo sincronizar USUARIO: ID de colaborador inválido',
      );
    }

    const username = `COLAB_${colaboradorId}`;
    const mail = `colab.${colaboradorId}@ioe.local`;
    const passwordBase =
      (plainPin ?? '').trim().length > 0
        ? (plainPin ?? '').trim()
        : `${colaborador.idEmpleado ?? colaboradorId}`;
    const passwordHash = await bcrypt.hash(passwordBase, 10);
    const nombre = this.fitVarchar(
      this.normalizeHumanTextOrNull(colaborador.nombre, 120),
      120,
    );
    const apellidos = this.fitVarchar(
      this.normalizeHumanTextOrNull(colaborador.apellido, 120),
      120,
    );

    const requestedRole = this.normalizeUpperNullable(requestedRoleRaw);
    const roleId = requestedRole
      ? await this.resolveUsuarioRoleId(requestedRole)
      : null;
    if (roleId != null && (!Number.isFinite(roleId) || roleId <= 0)) {
      throw new InternalServerErrorException(
        'No se pudo sincronizar USUARIO: ROL inválido',
      );
    }

    const existingByIdRows = await this.dataSource.query(
      `
      SELECT IDUSUARIO
      FROM dbo.USUARIO
      WHERE IDUSUARIO = @0;
      `,
      [colaboradorId],
    );
    const existsById =
      (existingByIdRows as Record<string, unknown>[]).length > 0;
    const roleUpdateSql = roleId == null ? '' : 'IDROL = @8,';
    const roleUpdateParams = roleId == null ? [] : [roleId];

    if (existsById) {
      await this.dataSource.query(
        `
        UPDATE dbo.USUARIO
        SET
          USERNAME = @1,
          PASSWORD_HASH = @2,
          NOMBRE = @3,
          APELLIDOS = @4,
          MAIL = @5,
          ESTATUS = @6,
          NIVEL = @7,
          ${roleUpdateSql}
          FCNR = GETDATE()
        WHERE IDUSUARIO = @0;
        `,
        [
          colaboradorId,
          username,
          passwordHash,
          nombre,
          apellidos,
          mail,
          colaborador.estado ? 'ACTIVO' : 'INACTIVO',
          1,
          ...roleUpdateParams,
        ],
      );
      return;
    }

    const existingByIdentityRows = await this.dataSource.query(
      `
      SELECT TOP 1 IDUSUARIO
      FROM dbo.USUARIO
      WHERE USERNAME = @0 OR MAIL = @1;
      `,
      [username, mail],
    );
    if ((existingByIdentityRows as Record<string, unknown>[]).length > 0) {
      const existingId = Number(
        existingByIdentityRows?.[0]?.IDUSUARIO ??
          existingByIdentityRows?.[0]?.idusuario ??
          0,
      );
      if (Number.isFinite(existingId) && existingId > 0) {
        await this.dataSource.query(
          `
          UPDATE dbo.USUARIO
          SET
            USERNAME = @1,
            PASSWORD_HASH = @2,
            NOMBRE = @3,
            APELLIDOS = @4,
            MAIL = @5,
            ESTATUS = @6,
            NIVEL = @7,
            ${roleUpdateSql}
            FCNR = GETDATE()
          WHERE IDUSUARIO = @0;
          `,
          [
            existingId,
            username,
            passwordHash,
            nombre,
            apellidos,
            mail,
            colaborador.estado ? 'ACTIVO' : 'INACTIVO',
            1,
            ...roleUpdateParams,
          ],
        );
        return;
      }
    }

    const insertRoleId =
      roleId ?? (await this.resolveUsuarioRoleId('TRABAJADOR'));

    await this.dataSource.query(
      `
      INSERT INTO dbo.USUARIO (
        USERNAME,
        PASSWORD_HASH,
        NOMBRE,
        APELLIDOS,
        MAIL,
        ESTATUS,
        NIVEL,
        IDROL,
        IDDEPTO,
        SUC,
        FORZAR_CAMBIO_PASS,
        FCNR
      )
      VALUES (
        @0,
        @1,
        @2,
        @3,
        @4,
        @5,
        @6,
        @7,
        NULL,
        NULL,
        0,
        GETDATE()
      );
      `,
      [
        username,
        passwordHash,
        nombre,
        apellidos,
        mail,
        colaborador.estado ? 'ACTIVO' : 'INACTIVO',
        1,
        insertRoleId,
      ],
    );
  }

  private async resolveUsuarioRoleId(
    requestedRole: string | null,
  ): Promise<number> {
    const preferred = requestedRole === 'ADMIN' ? 'ADMIN' : 'TRABAJADOR';
    try {
      const roleByNameRows = await this.dataSource.query(
        `
        SELECT TOP 1 IDROL
        FROM dbo.ROL
        WHERE
          UPPER(CONVERT(VARCHAR(100), ISNULL(ROL, ''))) = @0
          OR UPPER(CONVERT(VARCHAR(100), ISNULL(NOMBRE, ''))) = @0
          OR UPPER(CONVERT(VARCHAR(100), ISNULL(DESCRIPCION, ''))) = @0
        ORDER BY IDROL ASC;
        `,
        [preferred],
      );
      const byName = Number(
        roleByNameRows?.[0]?.IDROL ??
          roleByNameRows?.[0]?.idrol ??
          roleByNameRows?.[0]?.idRol ??
          0,
      );
      if (Number.isFinite(byName) && byName > 0) {
        return byName;
      }
    } catch (_) {
      // fallback below when schema de ROL no tiene columnas de nombre
    }

    const fallbackRows = await this.dataSource.query(
      `
      SELECT TOP 1 IDROL
      FROM dbo.ROL
      ORDER BY IDROL ASC;
      `,
    );
    const fallback = Number(
      fallbackRows?.[0]?.IDROL ??
        fallbackRows?.[0]?.idrol ??
        fallbackRows?.[0]?.idRol ??
        1,
    );
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
  }

  private normalizeUpperNullable(value: unknown) {
    const text = String(value ?? '')
      .trim()
      .toUpperCase();
    return text.length ? text : null;
  }

  private async logAuditEvent(input: {
    adminId: number | null;
    accion: string;
    ip: string | null;
    detalles: Record<string, unknown>;
  }) {
    try {
      await this.logsRepo.save(
        this.logsRepo.create({
          adminId: input.adminId,
          accion: input.accion,
          modulo: 'colaboradores',
          ipOrigen: input.ip,
          detalles: JSON.stringify(redactAuditSucursalTokens(input.detalles)),
        }),
      );
    } catch {
      // no-op: auditoria secundaria no bloquea flujo
    }
  }
}
