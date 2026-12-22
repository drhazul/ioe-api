import { PromocionesService } from './promociones.service';

describe('criterio administrativo de promociones', () => {
  const service = new PromocionesService({} as any);
  const check = (user: unknown) => (service as any).isAdmin(user);
  const originalIds = process.env.ADMIN_ROLE_IDS;
  const originalId = process.env.ADMIN_ROLE_ID;
  const originalNiveles = process.env.ADMIN_NIVELES;
  const originalNivel = process.env.ADMIN_NIVEL;

  beforeEach(() => {
    delete process.env.ADMIN_ROLE_IDS;
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
  });
  afterAll(() => {
    if (originalIds === undefined) delete process.env.ADMIN_ROLE_IDS;
    else process.env.ADMIN_ROLE_IDS = originalIds;
    if (originalId === undefined) delete process.env.ADMIN_ROLE_ID;
    else process.env.ADMIN_ROLE_ID = originalId;
    if (originalNiveles === undefined) delete process.env.ADMIN_NIVELES;
    else process.env.ADMIN_NIVELES = originalNiveles;
    if (originalNivel === undefined) delete process.env.ADMIN_NIVEL;
    else process.env.ADMIN_NIVEL = originalNivel;
  });

  it('no concede administración por rol ausente o vacío', () => {
    expect(check(undefined)).toBe(false);
    expect(check({ username: 'operador' })).toBe(false);
    expect(check({ roleId: null })).toBe(false);
    expect(check({ roleId: '' })).toBe(false);
    expect(check({ roleId: '  ' })).toBe(false);
  });

  it('conserva administradores explícitos y configuración', () => {
    expect(check({ roleId: 0 })).toBe(true);
    expect(check({ roleId: 1 })).toBe(false);
    expect(check({ username: 'admin' })).toBe(false);
    expect(check({ roleId: 2 })).toBe(false);
    process.env.ADMIN_ROLE_IDS = '17';
    expect(check({ roleId: 17 })).toBe(true);
    expect(check({ roleId: 0 })).toBe(false);
  });
});
