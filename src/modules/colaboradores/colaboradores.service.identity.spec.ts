import { DataSource, Repository } from 'typeorm';
import { HorarioEntity } from '../horarios/horario.entity';
import { IncidenciasVacacionesService } from '../incidencias-vacaciones/incidencias-vacaciones.service';
import { LogsAuditoriaEntity } from '../sucursales/logs-auditoria.entity';
import { SucursalEntity } from '../sucursales/sucursal.entity';
import { ColaboradorSucursalEntity } from './colaborador-sucursal.entity';
import { ColaboradorEntity } from './colaborador.entity';
import { ColaboradoresService } from './colaboradores.service';

describe('ColaboradoresService identity synchronization', () => {
  let query: jest.Mock;
  let service: ColaboradoresService;

  beforeEach(() => {
    query = jest.fn();
    service = new ColaboradoresService(
      {} as Repository<ColaboradorEntity>,
      {} as Repository<ColaboradorSucursalEntity>,
      {} as Repository<HorarioEntity>,
      {} as Repository<SucursalEntity>,
      {} as Repository<LogsAuditoriaEntity>,
      { query } as unknown as DataSource,
      {} as IncidenciasVacacionesService,
    );
  });

  const syncIdentity = () =>
    (
      service as unknown as {
        syncUsuarioIdentity: (
          colaborador: ColaboradorEntity,
          plainPin: string | null,
          requestedRole?: string | null,
        ) => Promise<void>;
      }
    ).syncUsuarioIdentity.bind(service);

  const colaborador = {
    id: 55,
    idEmpleado: '55',
    nombre: 'Freddy',
    apellido: 'Mendoza',
    estado: true,
  } as ColaboradorEntity;

  it('preserves existing IDROL when update omits role', async () => {
    query.mockResolvedValueOnce([{ IDUSUARIO: 55 }]).mockResolvedValueOnce([]);

    await syncIdentity()(colaborador, null);

    expect(query).toHaveBeenCalledTimes(2);
    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain('UPDATE dbo.USUARIO');
    expect(sql).not.toMatch(/IDROL\s*=/i);
    expect(params).toHaveLength(8);
  });

  it('changes IDROL only when an explicit role is supplied', async () => {
    query
      .mockResolvedValueOnce([{ IDROL: 9 }])
      .mockResolvedValueOnce([{ IDUSUARIO: 55 }])
      .mockResolvedValueOnce([]);

    await syncIdentity()(colaborador, null, 'ADMIN');

    expect(query).toHaveBeenCalledTimes(3);
    const [sql, params] = query.mock.calls[2] as [string, unknown[]];
    expect(sql).toMatch(/IDROL\s*=\s*@8/i);
    expect(params[8]).toBe(9);
  });
});
