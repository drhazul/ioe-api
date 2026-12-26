import * as XLSX from 'xlsx';
import { AltaMasivaService } from '../../modules/articulos/alta-masiva/alta-masiva.service';
import { ConteosService } from '../../modules/conteos/conteos.service';
import { DatArtService } from '../../modules/datart/datart.service';
import { parseSheet, sheetFor } from '../../modules/jrq/jrq-excel';
import { assertTrustedExcelUpload } from './trusted-excel-upload';

type TestBookType = 'xls' | 'xlsx';

function excelFile(rows: unknown[][], type: TestBookType, sheetName = 'Carga') {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  if (sheet.E2) sheet.E2.z = '0.00';
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  const buffer = Buffer.from(
    XLSX.write(book, { type: 'buffer', bookType: type }),
  );
  const extension = type === 'xls' ? 'xls' : 'xlsx';
  return {
    buffer,
    originalname: `fixture.${extension}`,
    mimetype:
      type === 'xls'
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  } as Express.Multer.File;
}

describe('Excel parser compatibility across imports', () => {
  const rows = [
    ['SUC', 'ART', 'UPC', 'DES', 'PVTA'],
    ['DF01', 'A000000001', '00012345678901', 'Artículo ejemplo', 125.5],
  ];

  it.each<TestBookType>(['xls', 'xlsx'])(
    'retains Conteos, DatArt and alta masiva semantics for .%s',
    (type) => {
      const file = excelFile(rows, type);
      expect(assertTrustedExcelUpload(file).extension).toBe(
        type === 'xls' ? '.xls' : '.xlsx',
      );

      const conteos = Object.create(ConteosService.prototype) as ConteosService;
      const conteoValues = (conteos as any).extractColumnValues(
        file,
        'ART',
        'SCLA2',
        'CONTEO-PRUEBA',
        'ARTICULO',
      );
      expect(conteoValues).toEqual(['A000000001']);

      const datArt = Object.create(DatArtService.prototype) as DatArtService;
      const datArtRows = (datArt as any).parseExcelRows(file.buffer);
      expect(datArtRows).toHaveLength(1);
      expect(datArtRows[0]).toMatchObject({
        SUC: 'DF01',
        ART: 'A000000001',
        UPC: '00012345678901',
        DES: 'Artículo ejemplo',
        PVTA: 125.5,
      });

      const alta = Object.create(AltaMasivaService.prototype) as AltaMasivaService;
      const altaRows = (alta as any).parseExcelRows(file.buffer);
      expect(altaRows).toHaveLength(1);
      expect(altaRows[0]).toMatchObject({
        SUC: 'DF01',
        ART: 'A000000001',
        UPC: '00012345678901',
        DES: 'Artículo ejemplo',
        PVTA: '125.50',
      });
    },
  );

  it('keeps JRQ restricted to XLSX while accepting its expected literal cells', () => {
    const xls = excelFile(
      [
        ['DEPA', 'DDEPA'],
        [17, 'Departamento ejemplo'],
      ],
      'xls',
      'JRQ_DEPA',
    );
    expect(() => parseSheet(xls, sheetFor('JRQ_DEPA'))).toThrow(
      'Formato no soportado. Usa .xlsx',
    );

    const xlsx = excelFile(
      [
        ['DEPA', 'DDEPA'],
        [17, 'Departamento ejemplo'],
      ],
      'xlsx',
      'JRQ_DEPA',
    );
    expect(parseSheet(xlsx, sheetFor('JRQ_DEPA'))).toMatchObject([
      {
        fila: 2,
        values: { DEPA: 17, DDEPA: 'Departamento ejemplo' },
        error: null,
      },
    ]);
  });
});
