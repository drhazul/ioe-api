import { UsersController } from './users.controller';

describe('respuestas de usuarios', () => {
  it('omite hash en listado, detalle, creación y edición', async () => {
    const row = { IDUSUARIO: 3, PASSWORD_HASH: 'hash-test', PASSWORD_TEMPORAL: 'temporal' };
    const service = { findAll: jest.fn().mockResolvedValue([row]), findOne: jest.fn().mockResolvedValue(row),
      create: jest.fn().mockResolvedValue(row), update: jest.fn().mockResolvedValue(row) };
    const controller = new UsersController(service as any);
    const results = [ ...(await controller.findAll()), await controller.findOne('3'),
      await controller.create({} as any), await controller.update('3', {} as any) ];
    for (const result of results) {
      expect(result).not.toHaveProperty('PASSWORD_HASH');
      expect(result).toHaveProperty('IDUSUARIO', 3);
    }
    expect(results[2]).toHaveProperty('PASSWORD_TEMPORAL', 'temporal');
    expect(row.PASSWORD_HASH).toBe('hash-test');
  });
});
