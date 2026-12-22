import { AccessController } from './access.controller';
import { AccessService } from './access.service';

describe('AccessController front menu admin identity', () => {
  const envKeys = [
    'ADMIN_ROLE_IDS',
    'ADMIN_ROLE_ID',
    'ADMIN_NIVELES',
    'ADMIN_NIVEL',
  ] as const;
  const previous = new Map(envKeys.map((key) => [key, process.env[key]]));

  afterEach(() => {
    for (const key of envKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('returns admin capability from the same role policy used by API guards', async () => {
    process.env.ADMIN_ROLE_IDS = '700';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;

    const service = {
      getFrontMenu: jest.fn().mockResolvedValue([]),
    } as unknown as AccessService;
    const controller = new AccessController(service);

    await expect(
      controller.getFrontMenu({ sub: '23', roleId: '700' }),
    ).resolves.toEqual({
      ok: true,
      data: [],
      message: 'ok',
      isAdmin: true,
    });
    await expect(
      controller.getFrontMenu({ sub: '24', roleId: '701' }),
    ).resolves.toEqual({
      ok: true,
      data: [],
      message: 'ok',
      isAdmin: false,
    });
  });
});
