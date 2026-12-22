import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cifrar, descifrar } from './cripto';
import {
  CsdRepositorio,
  EstadoCsdFolio,
  FilaCsd,
  GuardarFilaCsd,
  ResumenFilaCsd,
} from './csd.repositorio';
import { CsdService } from './csd.service';
import { generarCsdDePrueba } from './testing/csd-de-prueba';

const SECRETO = 'llave-de-cifrado-de-prueba';
const RFC = 'XIQB891116QE4';

/** Repositorio en memoria: las pruebas no tocan SQL Server. */
class RepoFalso {
  filas: GuardarFilaCsd[] = [];
  consultas = 0;
  foliosConsultados: string[] = [];

  guardar(fila: GuardarFilaCsd): Promise<void> {
    this.filas = this.filas.filter((f) => f.rfc !== fila.rfc);
    this.filas.push(fila);
    return Promise.resolve();
  }

  activoPorRfc(rfc: string): Promise<FilaCsd | null> {
    this.consultas += 1;
    const f = this.filas.find((x) => x.rfc.toUpperCase() === rfc);
    return Promise.resolve(
      f
        ? ({
            RFC: f.rfc,
            NOMBRE: f.nombre ?? null,
            NO_CERTIFICADO: f.noCertificado,
            REGIMEN_FISCAL: f.regimenFiscal,
            CODIGO_POSTAL: f.codigoPostal,
            CER: f.cer,
            LLAVE: f.llave,
            PASSWORD_CIFRADA: f.passwordCifrada,
            VIGENCIA_DESDE: f.vigenciaDesde,
            VIGENCIA_HASTA: f.vigenciaHasta,
          } as FilaCsd)
        : null,
    );
  }

  listar(): Promise<ResumenFilaCsd[]> {
    return Promise.resolve([]);
  }

  estadosPorFolios(idFols: readonly string[]): Promise<EstadoCsdFolio[]> {
    this.foliosConsultados = [...idFols];
    return Promise.resolve(
      idFols.map((idFol) => ({
        idFol,
        tieneCsd: idFol === 'FOL-1',
        noCertificado: idFol === 'FOL-1' ? '12345' : null,
      })),
    );
  }
}

function armar(opciones: { secreto?: string | undefined } = {}) {
  const repo = new RepoFalso();
  const config = {
    get: (k: string) =>
      k === 'CSD_CIFRADO_LLAVE'
        ? 'secreto' in opciones
          ? opciones.secreto
          : SECRETO
        : undefined,
  } as unknown as ConfigService;
  return {
    repo,
    service: new CsdService(repo as unknown as CsdRepositorio, config),
  };
}

function alta(generado = generarCsdDePrueba()) {
  return {
    cerBase64: generado.cer.toString('base64'),
    keyBase64: generado.key.toString('base64'),
    password: generado.password,
    regimenFiscal: '612',
    codigoPostal: '39000',
    usuario: 'sergio',
  };
}

describe('CsdService — alta', () => {
  it('toma el RFC del certificado y guarda la contrasena CIFRADA', async () => {
    const { service, repo } = armar();

    const r = await service.guardar(alta());

    expect(r.rfc).toBe(RFC);
    expect(r.noCertificado).toBe('30001000000500003364');
    expect(r.diasRestantes).toBeGreaterThan(0);

    const [fila] = repo.filas;
    expect(fila.rfc).toBe(RFC);
    // Lo que queda en la base no es la contrasena...
    expect(fila.passwordCifrada).not.toContain('contrasena-de-prueba');
    // ...pero con la llave del .env se recupera.
    expect(descifrar(fila.passwordCifrada, SECRETO)).toBe(
      'contrasena-de-prueba',
    );
  });

  it('rechaza la contrasena equivocada sin guardar nada', async () => {
    const { service, repo } = armar();

    await expect(
      service.guardar({ ...alta(), password: 'la-que-no-es' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.filas).toHaveLength(0);
  });

  it('rechaza un certificado vencido', async () => {
    const { service, repo } = armar();
    const vencido = generarCsdDePrueba({ diasDeVigencia: -1 });

    await expect(service.guardar(alta(vencido))).rejects.toThrow(/vencio/i);
    expect(repo.filas).toHaveLength(0);
  });

  it('rechaza un archivo vacio', async () => {
    const { service } = armar();
    await expect(service.guardar({ ...alta(), cerBase64: '' })).rejects.toThrow(
      /\.cer viene vacio/i,
    );
  });

  it('exige la llave de cifrado del .env', async () => {
    const { service } = armar({ secreto: undefined });
    await expect(service.guardar(alta())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('CsdService — estado CSD por folio', () => {
  it('normaliza y deduplica folios y devuelve solo su estado', async () => {
    const { service, repo } = armar();

    const estados = await service.estadosPorFolios([' FOL-1 ', 'FOL-1', 'FOL-2']);

    expect(repo.foliosConsultados).toEqual(['FOL-1', 'FOL-2']);
    expect(estados).toEqual([
      { idFol: 'FOL-1', tieneCsd: true, noCertificado: '12345' },
      { idFol: 'FOL-2', tieneCsd: false, noCertificado: null },
    ]);
  });

  it('rechaza payloads inválidos y lotes mayores a 500 folios', () => {
    const { service, repo } = armar();

    expect(() => service.estadosPorFolios('FOL-1')).toThrow(BadRequestException);
    expect(() => service.estadosPorFolios([''])).toThrow(BadRequestException);
    expect(() => service.estadosPorFolios([1])).toThrow(BadRequestException);
    expect(() => service.estadosPorFolios(Array.from({ length: 501 }, (_, i) => `F-${i}`))).toThrow(BadRequestException);
    expect(repo.foliosConsultados).toEqual([]);
  });
});

describe('CsdService — uso al timbrar', () => {
  it('devuelve el CSD listo para sellar, con regimen y CP', async () => {
    const { service } = armar();
    await service.guardar(alta());

    const emisor = await service.obtenerPorRfc(RFC);

    expect(emisor.csd.rfc).toBe(RFC);
    expect(emisor.regimenFiscal).toBe('612');
    expect(emisor.codigoPostal).toBe('39000');
  });

  it('no vuelve a la base en cada factura, pero la recarga tras un alta', async () => {
    const { service, repo } = armar();
    await service.guardar(alta());

    await service.obtenerPorRfc(RFC);
    await service.obtenerPorRfc(RFC);
    expect(repo.consultas).toBe(1);

    // Renovar el certificado debe invalidar lo que trae en memoria.
    await service.guardar(alta());
    await service.obtenerPorRfc(RFC);
    expect(repo.consultas).toBe(2);
  });

  it('dice claramente cuando un RFC no tiene certificado cargado', async () => {
    const { service } = armar();

    await expect(service.obtenerPorRfc('AAA010101AAA')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.obtenerPorRfc('AAA010101AAA')).rejects.toThrow(
      /Cargalo en \/cfdi\/csd/,
    );
  });

  it('avisa si la llave de cifrado ya no corresponde', async () => {
    const { service, repo } = armar();
    await service.guardar(alta());

    // Mismo repositorio, otra llave en el .env: no debe abrir el certificado.
    const otro = new CsdService(
      repo as unknown as CsdRepositorio,
      {
        get: (k: string) =>
          k === 'CSD_CIFRADO_LLAVE' ? 'llave-distinta' : undefined,
      } as unknown as ConfigService,
    );

    await expect(otro.obtenerPorRfc(RFC)).rejects.toThrow(
      /no se pudo descifrar/i,
    );
  });
});

describe('CSD producción: identidad y renovación de cuenta', () => {
  function prod(fila: FilaCsd) {
    const repo = { activoPorRfc: jest.fn().mockResolvedValue(fila) };
    const cfg = new ConfigService({
      QUADRUM_ENDPOINT: 'https://ws.cfdiquadrum.com.mx/timbrar',
      QUADRUM_CANCELAR_ENDPOINT: 'https://ws.cfdiquadrum.com.mx/cancelar',
      CSD_CIFRADO_LLAVE: SECRETO,
    });
    return {
      repo,
      service: new CsdService(repo as unknown as CsdRepositorio, cfg),
    };
  }
  function fila() {
    const g = generarCsdDePrueba({ noCertificado: '00001000000719639496' });
    return {
      RFC,
      CER: g.cer,
      LLAVE: g.key,
      PASSWORD_CIFRADA: cifrar(g.password, SECRETO),
      REGIMEN_FISCAL: '612',
      CODIGO_POSTAL: '39000',
      QUADRUM_USUARIO: 'cuenta-ficticia',
      QUADRUM_PASSWORD_CIFRADA: cifrar('password-ficticio', SECRETO),
    } as FilaCsd;
  }
  it('sin cuenta propia no usa respaldo global', async () => {
    const f = fila();
    f.QUADRUM_USUARIO = null;
    await expect(prod(f).service.obtenerPorRfc(RFC)).rejects.toThrow(
      /individual completa/,
    );
  });
  it('contraseña PAC corrupta bloquea en lugar de fallback', async () => {
    const f = fila();
    f.QUADRUM_PASSWORD_CIFRADA = 'dato-corrupto';
    await expect(prod(f).service.obtenerPorRfc(RFC)).rejects.toThrow(
      /descifrar la cuenta/,
    );
  });
  it('RFC del certificado debe coincidir con registro solicitado', async () => {
    await expect(
      prod(fila()).service.obtenerPorRfc('JICJ800630854'),
    ).rejects.toThrow(/no coincide/);
  });
  it('lectura posterior usa cuenta renovada sin caché de otra cuenta', async () => {
    const f = fila();
    const { service, repo } = prod(f);
    expect((await service.obtenerPorRfc(RFC)).credencialesPac?.usuario).toBe(
      'cuenta-ficticia',
    );
    f.QUADRUM_USUARIO = 'cuenta-renovada-ficticia';
    expect((await service.obtenerPorRfc(RFC)).credencialesPac?.usuario).toBe(
      'cuenta-renovada-ficticia',
    );
    expect(repo.activoPorRfc).toHaveBeenCalledTimes(2);
  });
});
