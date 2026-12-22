import { isAdminIdentity } from './admin-identity';

describe('isAdminIdentity', () => {
  const saved = {
    roleIds: process.env.ADMIN_ROLE_IDS,
    roleId: process.env.ADMIN_ROLE_ID,
    niveles: process.env.ADMIN_NIVELES,
    nivel: process.env.ADMIN_NIVEL,
  };

  beforeEach(() => {
    delete process.env.ADMIN_ROLE_IDS;
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
  });

  afterAll(() => {
    if (saved.roleIds === undefined) delete process.env.ADMIN_ROLE_IDS;
    else process.env.ADMIN_ROLE_IDS = saved.roleIds;
    if (saved.roleId === undefined) delete process.env.ADMIN_ROLE_ID;
    else process.env.ADMIN_ROLE_ID = saved.roleId;
    if (saved.niveles === undefined) delete process.env.ADMIN_NIVELES;
    else process.env.ADMIN_NIVELES = saved.niveles;
    if (saved.nivel === undefined) delete process.env.ADMIN_NIVEL;
    else process.env.ADMIN_NIVEL = saved.nivel;
  });

  it('usa rol cero por defecto y rechaza identidad incompleta', () => {
    expect(isAdminIdentity(undefined)).toBe(false);
    expect(isAdminIdentity({})).toBe(false);
    expect(isAdminIdentity({ roleId: '' })).toBe(false);
    expect(isAdminIdentity({ roleId: false })).toBe(false);
    expect(isAdminIdentity({ roleId: [] })).toBe(false);
    expect(isAdminIdentity({ nivel: 0 })).toBe(false);
    expect(isAdminIdentity({ roleId: 0 })).toBe(true);
    expect(isAdminIdentity({ roleId: 1 })).toBe(false);
  });

  it('respeta allowlists explícitas de rol y nivel', () => {
    process.env.ADMIN_ROLE_IDS = '17,18';
    process.env.ADMIN_NIVELES = '9';
    expect(isAdminIdentity({ roleId: 17 })).toBe(true);
    expect(isAdminIdentity({ roleId: 0 })).toBe(false);
    expect(isAdminIdentity({ nivel: 9 })).toBe(true);
    expect(isAdminIdentity({ roleId: 1, nivel: 1 })).toBe(false);
  });
});
