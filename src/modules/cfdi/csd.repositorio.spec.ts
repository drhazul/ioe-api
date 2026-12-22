import { CsdRepositorio } from './csd.repositorio';

describe('CsdRepositorio.estadosPorFolios', () => {
  it('consulta estado mínimo solo para folios solicitados y parametriza valores', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ existe: 1 }])
      .mockResolvedValueOnce([
        { IDFOL: 'FOL-1', NO_CERTIFICADO: '12345' },
        { IDFOL: 'FOL-2', NO_CERTIFICADO: null },
      ]);
    const repository = new CsdRepositorio({ query } as never);

    const result = await repository.estadosPorFolios(['FOL-1', 'FOL-2']);

    expect(query).toHaveBeenCalledTimes(2);
    const [sql, params] = query.mock.calls[1];
    expect(sql).toContain('FROM dbo.FAC_SVR_SHAP V');
    expect(sql).toContain('FROM dbo.FACT_CSD C');
    expect(sql).toContain('WHERE V.IDFOL IN (@0, @1)');
    expect(sql).not.toContain('CER,');
    expect(sql).not.toContain('LLAVE');
    expect(sql).not.toContain('PASSWORD_CIFRADA');
    expect(params).toEqual(['FOL-1', 'FOL-2']);
    expect(result).toEqual([
      { idFol: 'FOL-1', tieneCsd: true, noCertificado: '12345' },
      { idFol: 'FOL-2', tieneCsd: false, noCertificado: null },
    ]);
  });
});
