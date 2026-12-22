import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { FactClientShpEntity } from './factclientshp.entity';
import { CreateFactClientShpDto } from './dto/create-factclientshp.dto';
import { UpdateFactClientShpDto } from './dto/update-factclientshp.dto';



type FactClientUser = {
  sub?: number | string;
  roleId?: number | string;
  nivel?: number | string;
  username?: string | null;
  suc?: string | null;
};

@Injectable()
export class FactClientShpService {
  private facSvrShapColumnsCache: Set<string> | null = null;
  constructor(
    @InjectRepository(FactClientShpEntity)
    private readonly repo: Repository<FactClientShpEntity>,
    private readonly access: AccessService,
    private readonly dataSource: DataSource,
  ) {}

  private normalizeUsoCfdi(value: string) {
    const trimmed = value.trim();
    const parts = trimmed.split(' - ');
    return (parts[0] ?? trimmed).trim();
  }

  private parseRegimenFiscal(value: number | string) {
    if (typeof value === 'number') return value;
    const trimmed = value.trim();
    const match = trimmed.match(/^(\d+)/);
    if (!match) return NaN;
    return Number(match[1]);
  }

  private normalize(value: unknown) {
    return String(value ?? '').trim();
  }

  private normalizeUpper(value: unknown) {
    return this.normalize(value).toUpperCase();
  }

  private async getFacSvrShapColumns(manager: EntityManager) {
    if (this.facSvrShapColumnsCache) return this.facSvrShapColumnsCache;

    const tableRows = await manager.query(
      "SELECT CASE WHEN OBJECT_ID('dbo.FAC_SVR_SHAP','U') IS NULL THEN 0 ELSE 1 END AS HAS_TABLE",
    );
    const hasTable = Number((tableRows?.[0] ?? {}).HAS_TABLE ?? 0) === 1;
    if (!hasTable) {
      this.facSvrShapColumnsCache = new Set<string>();
      return this.facSvrShapColumnsCache;
    }

    const colsRows = await manager.query(
      `SELECT UPPER(name) AS COL
       FROM sys.columns
       WHERE object_id = OBJECT_ID('dbo.FAC_SVR_SHAP')`,
    );

    this.facSvrShapColumnsCache = new Set<string>(
      (colsRows ?? [])
        .map((row: Record<string, unknown>) =>
          String(row.COL ?? '')
            .trim()
            .toUpperCase(),
        )
        .filter((value: string) => value.length > 0),
    );
    return this.facSvrShapColumnsCache;
  }

  private async syncPendingFacSvrShapByCliente(
    manager: EntityManager,
    cliente: FactClientShpEntity,
    scope: string[] | null,
  ) {
    const columns = await this.getFacSvrShapColumns(manager);
    if (!columns.size) return;

    const clienColumn = columns.has('CLIEN')
      ? 'CLIEN'
      : columns.has('CLIENTE')
        ? 'CLIENTE'
        : null;
    if (!clienColumn) return;

    const setClauses: string[] = [];
    const params: unknown[] = [cliente.IDC];
    const addParam = (value: unknown) => {
      params.push(value);
      return `@${params.length - 1}`;
    };

    const addSet = (column: string, value: unknown) => {
      if (!columns.has(column.toUpperCase())) return;
      setClauses.push(`${column}=${addParam(value)}`);
    };

    addSet('RazonSocialReceptor', cliente.RAZONSOCIALRECEPTOR ?? null);
    addSet('RfcReceptor', cliente.RFCRECEPTOR ?? null);
    addSet('EmailReceptor', cliente.EMAILRECEPTOR ?? null);
    addSet('RfcEmisor', cliente.RFCEMISOR ?? null);
    addSet('UsoCfdi', cliente.USOCFDI ?? null);
    addSet('CodigoPostalReceptor', cliente.CODIGOPOSTALRECEPTOR ?? null);
    addSet('RegimenFiscalReceptor', cliente.REGIMENFISCALRECEPTOR ?? null);

    if (!setClauses.length) return;

    if (scope && (!scope.length || !columns.has('SUC'))) throw new ForbiddenException('Sin alcance de facturas');
    const sucFilter = scope ? ' AND SUC IN (' + scope.map(addParam).join(',') + ')' : '';
    const estatusParam = addParam('PENDIENTE');
    await manager.query(
      `UPDATE FAC_SVR_SHAP
         SET ${setClauses.join(', ')}
       WHERE ${clienColumn}=@0
         AND UPPER(LTRIM(RTRIM(ISNULL(CAST(ESTATUS AS NVARCHAR(255)), ''))))=${estatusParam}${sucFilter}`,
      params,
    );
  }

  private async scope(user?: FactClientUser | null, vista?: string, write?: 'canUpdate' | 'canCreate') {
    this.requireIdentity(user);
    const code = this.resolveVista(vista);
    this.requireAllowedWrite(vista, write);
    const authorization = await this.access.getEffectiveCrudAuthorization(
      user,
      code,
      'factclientshp',
    );
    this.requireCrudAuthorization(code, authorization, write);
    return this.resolveBranchScope(user, code);
  }

  private requireIdentity(user?: FactClientUser | null): asserts user is FactClientUser {
    if (!user?.sub || !user.username?.trim() || !String(user.roleId ?? '').trim()) {
      throw new ForbiddenException('Identidad requerida');
    }
  }

  private resolveVista(vista?: string): string {
    if (vista === undefined) return 'PV_CAJAS';
    if (vista === 'mtto') return 'FACTURA_MTTOCLIENTE';
    if (vista === 'credito') return 'GES_CRED';
    throw new BadRequestException('Vista desconocida');
  }

  private requireAllowedWrite(vista?: string, write?: 'canUpdate' | 'canCreate') {
    if (write === 'canCreate' && vista !== undefined) {
      throw new ForbiddenException('Sin permiso de alta fuera de punto de venta');
    }
  }

  private requireCrudAuthorization(
    code: string,
    authorization: Awaited<ReturnType<AccessService['getEffectiveCrudAuthorization']>>,
    write?: 'canUpdate' | 'canCreate',
  ) {
    if (code === 'GES_CRED' && !authorization.accesoTotal) {
      throw new ForbiddenException('Acceso total requerido para gestión de crédito');
    }
    if (!authorization.permissions.canRead || (write && !authorization.permissions[write])) {
      throw new ForbiddenException('Sin permiso para operar clientes');
    }
  }

  private async resolveBranchScope(user: FactClientUser, code: string) {
    const scope = await this.access.getUserBranchScope(user, code);
    if (scope.accesoTotal) return null;
    if (scope.sucursales.length) return scope.sucursales;
    const suc = this.normalizeUpper(user.suc);
    if (!suc || suc === '000') throw new ForbiddenException('Usuario sin sucursal autorizada');
    return [suc];
  }

  async branchCatalog(user: FactClientUser, vista?: string) {
    const scope = await this.scope(user, vista);
    const filter = scope ? ' AND SUC IN (' + scope.map((_, i) => '@' + i).join(',') + ')' : '';
    return this.repo.query(
      `SELECT LTRIM(RTRIM(SUC)) SUC, [DESC], ENCAR, RFC FROM dbo.DAT_SUC
       WHERE LTRIM(RTRIM(SUC)) <> ''${filter} ORDER BY SUC`, scope ?? [],
    );
  }

  async findAuthorizedSucs(user?: FactClientUser | null, vista?: string) {
    const scope = await this.scope(user, vista);
    if (scope) return scope;
    const rows = await this.repo.query("SELECT DISTINCT LTRIM(RTRIM(SUC)) SUC FROM dbo.DAT_SUC WHERE LTRIM(RTRIM(SUC)) <> '' ORDER BY SUC");
    return rows.map((r: { SUC: string }) => r.SUC);
  }

  async findAll(query?: { suc?: string }, user?: FactClientUser | null, vista?: string) {
    const sucFilter = this.normalizeUpper(query?.suc);
    const table = this.repo.metadata.tablePath;

    const allowedSucs = await this.scope(user, vista);
    if (!allowedSucs) {
      if (sucFilter) {
        return this.repo.query(
          `SELECT * FROM ${table} WHERE UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = @0 ORDER BY IDC ASC`,
          [sucFilter],
        );
      }
      return this.repo.query(`SELECT * FROM ${table} ORDER BY IDC ASC`);
    }

    if (!allowedSucs.length) {
      throw new ForbiddenException(
        'Usuario sin sucursal autorizada para acceder a clientes',
      );
    }

    if (sucFilter) {
      if (!allowedSucs.includes(sucFilter)) {
        throw new ForbiddenException(
          `Sucursal ${sucFilter} no autorizada para facturación`,
        );
      }
      return this.repo.query(
        `SELECT * FROM ${table} WHERE UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = @0 ORDER BY IDC ASC`,
        [sucFilter],
      );
    }

    const placeholders = allowedSucs.map((_, idx) => `@${idx}`);
    return this.repo.query(
      `SELECT * FROM ${table} WHERE UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) IN (${placeholders.join(
        ', ',
      )}) ORDER BY IDC ASC`,
      allowedSucs,
    );
  }

  async findOne(
    id: number,
    user?: FactClientUser | null,
    vista?: string,
  ): Promise<FactClientShpEntity> {
    return this.findScoped(id, await this.scope(user, vista));
  }

  private async findScoped(id: number, allowedSucs: string[] | null) {
    const table = this.repo.metadata.tablePath;
    if (!allowedSucs) {
      const rows = (await this.repo.query(
        `SELECT TOP 1 * FROM ${table} WHERE IDC = @0`,
        [id],
      )) as FactClientShpEntity[];
      if (!rows?.length)
        throw new NotFoundException(`FACT_CLIENT_SHP ${id} no existe`);
      return rows[0];
    }

    if (!allowedSucs.length) {
      throw new NotFoundException(`FACT_CLIENT_SHP ${id} no existe`);
    }

    const placeholders = allowedSucs.map((_, idx) => `@${idx + 1}`);
    const params = [id, ...allowedSucs];
    const rows = (await this.repo.query(
      `SELECT TOP 1 * FROM ${table} WHERE IDC = @0 AND UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) IN (${placeholders.join(
        ', ',
      )})`,
      params,
    )) as FactClientShpEntity[];
    if (!rows?.length)
      throw new NotFoundException(`FACT_CLIENT_SHP ${id} no existe`);
    return rows[0];
  }

  async create(dto: CreateFactClientShpDto, user?: FactClientUser | null, vista?: string) {
    const scope = await this.scope(user, vista, 'canCreate');
    const sucFinal = this.normalizeUpper(dto.SUC || user?.suc);
    if (scope && !scope.includes(sucFinal)) throw new ForbiddenException('Sucursal no autorizada');
    if (!sucFinal) throw new BadRequestException('SUC requerida');

    const usoCfdi = this.normalizeUsoCfdi(dto.USOCFDI ?? '');
    if (!usoCfdi) throw new BadRequestException('UsoCfdi requerido');

    const regimenFiscal = this.parseRegimenFiscal(dto.REGIMENFISCALRECEPTOR);
    if (!Number.isFinite(regimenFiscal) || regimenFiscal <= 0) {
      throw new BadRequestException('RegimenFiscalReceptor inválido');
    }

    const params = [
      sucFinal,
      dto.RAZONSOCIALRECEPTOR,
      dto.RFCRECEPTOR,
      dto.EMAILRECEPTOR,
      dto.RFCEMISOR,
      usoCfdi,
      dto.CODIGOPOSTALRECEPTOR,
      regimenFiscal,
      dto.DOMI ?? null,
      dto.NCEL ?? null,
      dto.OPTICA ?? null,
    ];

    let result: any[];
    try {
      result = await this.dataSource.query(
        `
        DECLARE @IDC_OUT FLOAT;
        EXEC dbo.sp_factclientshp_create
          @SUC=@0,
          @RazonSocialReceptor=@1,
          @RfcReceptor=@2,
          @EmailReceptor=@3,
          @RfcEmisor=@4,
          @UsoCfdi=@5,
          @CodigoPostalReceptor=@6,
          @RegimenFiscalReceptor=@7,
          @DOMI=@8,
          @NCEL=@9,
          @OPTICA=@10,
          @IDC_OUT=@IDC_OUT OUTPUT;
        SELECT @IDC_OUT AS IDC_GENERADO;
        `,
        params,
      );
    } catch (err: any) {
      throw new BadRequestException(
        `No se pudo crear FACT_CLIENT_SHP: ${err?.message ?? 'error inesperado'}`,
      );
    }

    const firstRow = result?.[0] ?? null;
    let idc: any =
      firstRow?.IDC_GENERADO ??
      firstRow?.IDC ??
      firstRow?.Idc ??
      firstRow?.idc ??
      null;
    if (!idc && firstRow) {
      const key = Object.keys(firstRow).find((k) => {
        const normalized = k.toLowerCase();
        return (
          normalized === 'idc' ||
          normalized === 'idc_generado' ||
          normalized === 'idc_out'
        );
      });
      if (key) idc = firstRow[key];
    }

    const idcNumber = typeof idc === 'number' ? idc : Number(idc);
    if (!Number.isFinite(idcNumber)) {
      // Si el SP retornó directamente el registro, úsalo como respuesta
      if (firstRow && firstRow.IDC !== undefined) {
        return firstRow;
      }
      throw new ConflictException('No se pudo generar IDC');
    }

    const rows = await this.dataSource.query(
      `SELECT * FROM ${this.repo.metadata.tablePath} WHERE IDC = @0`,
      [idcNumber],
    );
    if (!rows?.length)
      throw new NotFoundException(`FACT_CLIENT_SHP ${idcNumber} no existe`);
    return rows[0];
  }

  async update(
    id: number,
    dto: UpdateFactClientShpDto,
    user?: FactClientUser | null,
    vista?: string,
  ): Promise<FactClientShpEntity> {
    const scope = await this.scope(user, vista, 'canUpdate');
    if (dto.L_CRED !== undefined && vista !== 'credito') {
      throw new ForbiddenException('Acceso a gestion de credito requerido');
    }
    const row = await this.findScoped(id, scope);
    return this.updateResolvedRow(row, dto, scope);
  }

  async updateFromFacturacion(
    id: number,
    dto: UpdateFactClientShpDto,
    scope: string[] | null,
  ): Promise<FactClientShpEntity> {
    if (dto.L_CRED !== undefined) {
      throw new ForbiddenException('Acceso a gestión de crédito requerido');
    }
    const rows = (await this.repo.query(
      `SELECT TOP 1 * FROM ${this.repo.metadata.tablePath} WHERE IDC = @0`,
      [id],
    )) as FactClientShpEntity[];
    if (!rows?.length) {
      throw new NotFoundException(`FACT_CLIENT_SHP ${id} no existe`);
    }
    return this.updateResolvedRow(rows[0], dto, null, scope);
  }

  private async updateResolvedRow(
    row: FactClientShpEntity,
    dto: UpdateFactClientShpDto,
    scope: string[] | null,
    pendingScope: string[] | null = scope,
  ): Promise<FactClientShpEntity> {
    const partial: Partial<FactClientShpEntity> = {};
    if (dto.CLIEN_UNI !== undefined) partial.CLIEN_UNI = dto.CLIEN_UNI ?? null;
    if (dto.TIPO !== undefined) partial.TIPO = dto.TIPO ?? null;
    if (dto.FCNR !== undefined)
      partial.FCNR = dto.FCNR ? new Date(dto.FCNR) : null;
    if (dto.RAZONSOCIALRECEPTOR !== undefined)
      partial.RAZONSOCIALRECEPTOR = dto.RAZONSOCIALRECEPTOR;
    if (dto.DOMI !== undefined) partial.DOMI = dto.DOMI ?? null;
    if (dto.RFCRECEPTOR !== undefined) partial.RFCRECEPTOR = dto.RFCRECEPTOR;
    if (dto.NCEL !== undefined) partial.NCEL = dto.NCEL ?? null;
    if (dto.NTJT !== undefined) partial.NTJT = dto.NTJT ?? null;
    if (dto.EMAILRECEPTOR !== undefined)
      partial.EMAILRECEPTOR = dto.EMAILRECEPTOR;
    if (dto.RFCEMISOR !== undefined) partial.RFCEMISOR = dto.RFCEMISOR;
    if (dto.OPTICA !== undefined) partial.OPTICA = dto.OPTICA ?? null;
    if (dto.USOCFDI !== undefined) {
      const usoCfdi = this.normalizeUsoCfdi(dto.USOCFDI ?? '');
      if (!usoCfdi) throw new BadRequestException('UsoCfdi requerido');
      partial.USOCFDI = usoCfdi;
    }
    if (dto.CODIGOPOSTALRECEPTOR !== undefined) {
      partial.CODIGOPOSTALRECEPTOR = dto.CODIGOPOSTALRECEPTOR;
    }
    if (dto.REGIMENFISCALRECEPTOR !== undefined) {
      const regimenFiscal = this.parseRegimenFiscal(dto.REGIMENFISCALRECEPTOR);
      if (!Number.isFinite(regimenFiscal) || regimenFiscal <= 0) {
        throw new BadRequestException('RegimenFiscalReceptor inválido');
      }
      partial.REGIMENFISCALRECEPTOR = regimenFiscal;
    }
    if (dto.VF !== undefined) partial.VF = dto.VF ?? null;
    if (dto.ESTATUS !== undefined) partial.ESTATUS = dto.ESTATUS ?? null;
    if (dto.DATVAL !== undefined) partial.DATVAL = dto.DATVAL ?? null;
    if (dto.MOD !== undefined) partial.MOD = dto.MOD ?? null;
    // Regla de facturación: al editar datos fiscales se conserva la SUC original.
    // No se permite reasignar sucursal en updates de FACT_CLIENT_SHP.
    if (dto.DESCUENTOAPLI !== undefined)
      partial.DESCUENTOAPLI = dto.DESCUENTOAPLI ?? null;

    const updated = this.repo.merge(row, partial);

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.query(
        `SELECT SUC FROM ${this.repo.metadata.tablePath} WITH (UPDLOCK,HOLDLOCK) WHERE IDC=@0`, [row.IDC],
      );
      if (locked.length !== 1 || (scope && !scope.includes(this.normalizeUpper(locked[0].SUC))) ||
          this.normalizeUpper(locked[0].SUC) !== this.normalizeUpper(row.SUC)) {
        throw new ConflictException('Sucursal del cliente modificada');
      }
      const trxRepo = manager.getRepository(FactClientShpEntity);
      const saved = await trxRepo.save(updated);
      if (dto.L_CRED !== undefined) {
        await manager.query(
          `UPDATE ${this.repo.metadata.tablePath} SET L_CRED = @0 WHERE IDC = @1`,
          [dto.L_CRED, saved.IDC],
        );
      }
      await this.syncPendingFacSvrShapByCliente(manager, saved, pendingScope);
      const rows = (await manager.query(
        `SELECT TOP 1 * FROM ${this.repo.metadata.tablePath} WHERE IDC = @0`,
        [saved.IDC],
      )) as FactClientShpEntity[];
      return rows?.[0] ?? saved;
    });
  }

  async remove(id: number) {
    const row = await this.findOne(id);
    try {
      await this.repo.remove(row);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar FACT_CLIENT_SHP ${id} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }
    return { deleted: true, IDC: id };
  }
}
