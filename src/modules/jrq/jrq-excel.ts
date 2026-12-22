import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  assertTrustedExcelUpload,
  assertTrustedWorkbookBounds,
} from '../../common/security/trusted-excel-upload';
import { JrqDepaEntity } from '../jrqdepa/jrqdepa.entity';
import { JrqSubdEntity } from '../jrqsubd/jrqsubd.entity';
import { JrqClasEntity } from '../jrqclas/jrqclas.entity';
import { JrqSclaEntity } from '../jrqscla/jrqscla.entity';
import { JrqScla2Entity } from '../jrqscla2/jrqscla2.entity';
import { JrqGuiaEntity } from '../jrqguia/jrqguia.entity';

export const sheets = [
  { name: 'JRQ_DEPA', entity: JrqDepaEntity, fields: ['DEPA', 'DDEPA'] },
  {
    name: 'JRQ_SUBD',
    entity: JrqSubdEntity,
    fields: ['SUBD', 'DSUBD', 'DEPA'],
  },
  {
    name: 'JRQ_CLAS',
    entity: JrqClasEntity,
    fields: ['CLAS', 'DCLAS', 'SUBD'],
  },
  {
    name: 'JRQ_SCLA',
    entity: JrqSclaEntity,
    fields: ['SCLA', 'DSCLA', 'CLAS'],
  },
  {
    name: 'JRQ_SCLA2',
    entity: JrqScla2Entity,
    fields: ['SCLA2', 'DSCLA2', 'SCLA'],
  },
  {
    name: 'JRQ_GUIA',
    entity: JrqGuiaEntity,
    fields: ['GUIA', 'DESCORT', 'SCLA2'],
  },
];
export type Sheet = (typeof sheets)[number];
export type Values = Record<string, string | number | null>;
export function sheetFor(raw: string) {
  const sheet = sheets.find((s) => s.name === raw.toUpperCase());
  if (!sheet) throw new BadRequestException('Hoja JRQ desconocida');
  return sheet;
}
function templateNote(sheet: Sheet, field: string) {
  const isKey = field === sheet.fields[0];
  const isParent = field === sheet.fields[2];
  const example =
    field === 'GUIA'
      ? 'GUIA-EJEMPLO-REEMPLAZAR (texto)'
      : isKey || isParent
        ? '[CLAVE NUMERICA DE EJEMPLO]'
        : '[DESCRIPCION DE EJEMPLO]';
  const requirement = isKey
    ? 'Clave obligatoria; sustituir por clave real antes de importar.'
    : 'Campo opcional; puede quedar vacío (NULL).';
  return `Campo ${field}. Ejemplo ilustrativo solo en esta nota: ${example}. ${requirement} No copiar la nota como dato.`;
}
export async function workbook(load?: (s: Sheet) => Promise<Values[]>) {
  const book = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const ws = book.addWorksheet(sheet.name, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    ws.columns = sheet.fields.map((key, i) => ({
      key,
      header: key,
      width: i === 1 ? 54 : 32,
    }));
    ws.autoFilter = { from: 'A1', to: sheet.fields.length === 2 ? 'B1' : 'C1' };
    ws.getRow(1).eachCell((cell, i) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF153953' },
      };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.note = templateNote(sheet, sheet.fields[i - 1]);
    });
    if (sheet.fields[0] === 'GUIA') ws.getColumn(1).numFmt = '@';
    if (load) ws.addRows(await load(sheet));
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
export function parseSheet(file: Express.Multer.File, sheet: Sheet) {
  const { buffer } = assertTrustedExcelUpload(file, { allowLegacyXls: false });
  let book: XLSX.WorkBook;
  try {
    book = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: true,
      sheets: [sheet.name],
    });
  } catch {
    throw new BadRequestException('No se pudo leer el archivo XLSX');
  }
  const ws = book.Sheets[sheet.name];
  if (!ws?.['!ref'])
    throw new BadRequestException('Falta la hoja ' + sheet.name);
  assertTrustedWorkbookBounds({
    SheetNames: [sheet.name],
    Sheets: { [sheet.name]: ws },
  });
  const range = XLSX.utils.decode_range(ws['!ref']);
  if (
    range.s.r !== 0 ||
    range.s.c !== 0 ||
    range.e.c !== sheet.fields.length - 1
  )
    throw new BadRequestException(
      'Los encabezados deben comenzar en A1 y coincidir con la plantilla',
    );
  const cell = (r: number, c: number) =>
    ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
  const headers = Array.from({ length: range.e.c + 1 }, (_, i) =>
    String(cell(0, i)?.v ?? '')
      .trim()
      .toUpperCase(),
  );
  if (
    headers.length !== sheet.fields.length ||
    sheet.fields.some((h) => !headers.includes(h)) ||
    headers.some((_, i) => cell(0, i)?.f)
  )
    throw new BadRequestException(
      'Encabezados esperados: ' + sheet.fields.join(', '),
    );
  const rows: { fila: number; values: Values; error: string | null }[] = [];
  for (let r = 1; r <= range.e.r; r++) {
    const cells = sheet.fields.map((h) => cell(r, headers.indexOf(h)));
    if (cells.every((c) => !c?.f && (c?.v == null || c.v === ''))) continue;
    const values: Values = {};
    const errors: string[] = [];
    sheet.fields.forEach((field, i) => {
      const c = cells[i],
        v = c?.v;
      values[field] = null;
      if (c?.f || c?.t === 'e' || c?.t === 'd' || c?.t === 'b') {
        errors.push(field + ' requiere un valor literal');
        return;
      }
      if (v == null || v === '') {
        if (i === 0) errors.push('Clave obligatoria');
        return;
      }
      if (i === 1 || field === 'GUIA') {
        if (typeof v !== 'string' || v.length > 255 || (!i && !v.trim()))
          errors.push(field + ' requiere texto de hasta 255 caracteres');
        else values[field] = v;
      } else {
        const raw = String(v).trim();
        if (
          !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) ||
          !Number.isFinite(Number(raw))
        )
          errors.push(field + ' requiere un numero');
        else values[field] = Number(raw);
      }
    });
    rows.push({ fila: r + 1, values, error: errors.join('; ') || null });
  }
  if (!rows.length)
    throw new BadRequestException(
      'Hoja sin registros. Los ejemplos son notas.',
    );
  return rows;
}
